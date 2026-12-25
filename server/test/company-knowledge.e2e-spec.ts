import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from './http-test';
import { configureTestSecurity } from './security-test-app';
import { FakeMailProvider } from './fake-mail.provider';
import { MailProvider } from '../src/auth/mail.provider';
import { jwtConstants } from '../src/auth/auth.constants';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { User, UserRole } from '../generated/prisma/client';
import { LocalAttachmentStorage } from '../src/tickets/attachment-storage';
import { COMPANY_KNOWLEDGE_UPLOAD_LIMIT } from '../src/company-knowledge/company-knowledge-upload.interceptor';
import { CompanyKnowledgeStorage } from '../src/company-knowledge/company-knowledge.storage';
import { removeFixtures, removeKnowledgeDocuments } from './fixture-cleanup';

// The test database keeps earlier runs' documents and identical files are
// refused as duplicates, so each run uploads its own bytes.
const run = randomUUID();
const text = (content: string) => Buffer.from(`${content}\n${run}\n`);

function validPdf() {
  const prefix = `%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%${run}-${randomUUID()}\n`;
  const xrefOffset = Buffer.byteLength(prefix);
  return Buffer.from(
    `${prefix}xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );
}

describe('Company knowledge documents (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let storageDir: string;
  let storage: CompanyKnowledgeStorage;
  const previousStorage = process.env.ATTACHMENT_STORAGE_DIR;
  const users: Record<string, User> = {};
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (name: string) =>
    jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    });
  const get = <P extends string>(path: P, who: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token(who)}`);
  const upload = <P extends string>(
    path: P,
    who: string,
    bytes: Buffer,
    filename: string,
    contentType?: string,
  ) => {
    const uploadRequest = request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token(who)}`);
    return contentType
      ? uploadRequest.attach('file', bytes, { filename, contentType })
      : uploadRequest.attach('file', bytes, filename);
  };

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'eds-knowledge-test-'));
    process.env.ATTACHMENT_STORAGE_DIR = storageDir;
    const module = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
    storage = app.get(CompanyKnowledgeStorage);
  });

  afterAll(async () => {
    await app?.close();
    await rm(storageDir, { recursive: true, force: true });
    if (previousStorage === undefined)
      delete process.env.ATTACHMENT_STORAGE_DIR;
    else process.env.ATTACHMENT_STORAGE_DIR = previousStorage;
  });

  beforeEach(async () => {
    const prefix = randomUUID();
    for (const [name, role] of Object.entries({
      superAdmin: UserRole.SUPER_ADMIN,
      admin: UserRole.ADMIN,
      manager: UserRole.MANAGER,
      agent: UserRole.AGENT,
      employee: UserRole.EMPLOYEE,
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${name}-${prefix}`.slice(0, 50),
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role,
          status: 'ACTIVE',
        },
      });
    }
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    const ids = Object.values(users).map((user) => user.id);
    // Everything this test uploaded goes, append-only revisions included.
    const documents = await db.companyKnowledgeDocument.findMany({
      where: { versions: { some: { uploadedById: { in: ids } } } },
      select: {
        id: true,
        versions: { select: { storageKey: true } },
      },
    });
    await Promise.all(
      documents.flatMap((document) =>
        document.versions.map((version) => storage.remove(version.storageKey)),
      ),
    );
    await removeKnowledgeDocuments(
      db,
      documents.map((document) => document.id),
    );
    await removeFixtures(db, { users: ids });
    for (const name of Object.keys(users)) delete users[name];
    await rm(storageDir, { recursive: true, force: true });
  });

  it('lets SUPER_ADMIN upload, list, inspect and download the unchanged original', async () => {
    const original = validPdf();
    const filename = `policy-${randomUUID()}.pdf`;
    const uploaded = await upload(
      '/company-knowledge/documents',
      'superAdmin',
      original,
      filename,
      'application/pdf',
    ).expect(201);
    expect(uploaded.body).toMatchObject({
      title: filename,
      versions: [
        {
          versionNumber: 1,
          originalName: filename,
          contentType: 'application/pdf',
          byteSize: original.length,
          sha256: createHash('sha256').update(original).digest('hex'),
          status: 'UPLOADED',
        },
      ],
    });
    expect(JSON.stringify(uploaded.body)).not.toContain('storageKey');

    const documentId = uploaded.body.id;
    const versionId = uploaded.body.versions[0].id;
    const listed = await get(
      `/company-knowledge/documents?search=${encodeURIComponent(filename)}`,
      'superAdmin',
    ).expect(200);
    expect(listed.body.items).toHaveLength(1);
    expect(
      (listed.body as unknown as { queue: object[] }).queue,
    ).toContainEqual(
      expect.objectContaining({ id: versionId, status: 'UPLOADED' }),
    );
    expect(listed.body.items[0]).toMatchObject({
      id: documentId,
      title: filename,
      _count: { versions: 1 },
    });
    const details = await get(
      `/company-knowledge/documents/${documentId}`,
      'superAdmin',
    ).expect(200);
    expect(details.body.versions[0]).toMatchObject({
      id: versionId,
      sha256: createHash('sha256').update(original).digest('hex'),
    });
    expect(JSON.stringify(details.body)).not.toContain('storageKey');

    const storedVersion =
      await db.companyKnowledgeDocumentVersion.findUniqueOrThrow({
        where: { id: versionId },
        select: { storageKey: true },
      });
    const knowledgeObject = join(
      storageDir,
      'company-knowledge',
      storedVersion.storageKey,
    );
    expect(await readFile(knowledgeObject)).toEqual(original);
    expect(
      await readFile(join(storageDir, storedVersion.storageKey)).catch(
        () => undefined,
      ),
    ).toBeUndefined();
    const downloaded = await get(
      `/company-knowledge/versions/${versionId}/download`,
      'superAdmin',
    ).expect(200);
    if (!Buffer.isBuffer(downloaded.body))
      throw new Error('Expected downloaded file bytes');
    expect(downloaded.body).toEqual(original);
    expect(downloaded.headers['x-content-type-options']).toBe('nosniff');
    expect(downloaded.headers['cache-control']).toContain('no-store');
  });

  it('stores replacement uploads as new versions without changing a published version', async () => {
    const first = await upload(
      '/company-knowledge/documents',
      'superAdmin',
      validPdf(),
      'policy.pdf',
      'application/pdf',
    ).expect(201);
    const documentId = first.body.id;
    const firstVersionId = first.body.versions[0].id;
    // Publishing needs an approved revision (enforced by the database).
    const revision = await db.companyKnowledgeExtractionRevision.create({
      data: {
        versionId: firstVersionId,
        revisionNumber: 1,
        text: 'Policy',
        sourceSha256: 'a'.repeat(64),
        extractorVersion: 'test',
        normalizationVersion: 'test',
        projectionVersion: 'test',
        provenanceStatus: 'UNAVAILABLE',
      },
    });
    await db.companyKnowledgeDocumentVersion.update({
      where: { id: firstVersionId },
      data: {
        status: 'PUBLISHED',
        approvedExtractionRevisionId: revision.id,
        approvedById: users.superAdmin.id,
        approvedAt: new Date(),
      },
    });

    const replacementBytes = text('# Updated policy');
    const replacement = await upload(
      `/company-knowledge/documents/${documentId}/versions`,
      'superAdmin',
      replacementBytes,
      'policy.md',
      'text/markdown',
    ).expect(201);
    expect(replacement.body).toMatchObject({
      versionNumber: 2,
      status: 'UPLOADED',
      originalName: 'policy.md',
    });
    const versions = await db.companyKnowledgeDocumentVersion.findMany({
      where: { documentId },
      orderBy: { versionNumber: 'asc' },
    });
    expect(versions.map((version) => version.status)).toEqual([
      'PUBLISHED',
      'UPLOADED',
    ]);

    // QA M5: with version 2 rejected, the list still shows version 1 as the
    // published one, also when many newer versions push it past the list.
    await db.companyKnowledgeDocumentVersion.update({
      where: { id: versions[1].id },
      data: { status: 'REJECTED' },
    });
    for (let number = 3; number <= 13; number++)
      await db.companyKnowledgeDocumentVersion.create({
        data: {
          documentId,
          versionNumber: number,
          uploadedById: users.superAdmin.id,
          originalName: 'policy.md',
          contentType: 'text/markdown',
          byteSize: 1,
          sha256: randomBytes(32).toString('hex'),
          storageKey: randomUUID(),
          status: 'REJECTED',
        },
      });
    const listed = await get(
      `/company-knowledge/documents?page=1&pageSize=50&search=${encodeURIComponent(first.body.title)}`,
      'superAdmin',
    ).expect(200);
    const row = (
      listed.body.items as {
        id: number;
        _count: { versions: number };
        versions: { versionNumber: number; status: string }[];
      }[]
    ).find(({ id }) => id === documentId)!;
    expect(row._count.versions).toBe(13);
    expect(row.versions[0]).toMatchObject({
      versionNumber: 13,
      status: 'REJECTED',
    });
    expect(row.versions).toContainEqual(
      expect.objectContaining({ versionNumber: 1, status: 'PUBLISHED' }),
    );
  });

  it('keeps the live version when a new one cannot go live because AI search is not set up', async () => {
    const previousKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const created = await upload(
        '/company-knowledge/documents',
        'superAdmin',
        text('Version one'),
        'travel.txt',
        'text/plain',
      ).expect(201);
      const documentId = created.body.id;
      const liveId = created.body.versions[0].id;
      const addRevision = (versionId: number, content: string) =>
        db.companyKnowledgeExtractionRevision.create({
          data: {
            versionId,
            revisionNumber: 1,
            text: content,
            provenanceStatus: 'VERIFIED',
            extractorVersion: 'test',
            normalizationVersion: 'test',
            projectionVersion: 'test',
            sourceSha256: createHash('sha256').update(content).digest('hex'),
          },
        });
      const live = await addRevision(liveId, 'Version one');
      await db.companyKnowledgeDocumentVersion.update({
        where: { id: liveId },
        data: {
          status: 'PUBLISHED',
          approvedExtractionRevisionId: live.id,
          approvedById: users.superAdmin.id,
          approvedAt: new Date(),
          searchIndexStatus: 'READY',
          searchIndexedAt: new Date(),
        },
      });
      const next = await db.companyKnowledgeDocumentVersion.create({
        data: {
          documentId,
          versionNumber: 2,
          originalName: 'travel-2.txt',
          contentType: 'text/plain',
          byteSize: 11,
          sha256: createHash('sha256').update(randomUUID()).digest('hex'),
          storageKey: randomUUID(),
          status: 'READY_FOR_REVIEW',
          uploadedById: users.superAdmin.id,
        },
      });
      const revision = await addRevision(next.id, 'Version two');

      const refused = await request(app.getHttpServer())
        .post(`/company-knowledge/versions/${next.id}/publish`)
        .set('Authorization', `Bearer ${token('superAdmin')}`)
        .send({ revisionId: revision.id })
        .expect(409);
      expect((refused.body as { message: string }).message).toContain(
        'AI search is not set up',
      );

      const versions = await db.companyKnowledgeDocumentVersion.findMany({
        where: { documentId },
        orderBy: { versionNumber: 'asc' },
        select: { status: true, searchIndexStatus: true },
      });
      expect(versions[0]).toEqual({
        status: 'PUBLISHED',
        searchIndexStatus: 'READY',
      });
      expect(versions[1].status).toBe('READY_FOR_REVIEW');

      const read = async (path: string) =>
        (await get(path, 'admin').expect(200)).body as {
          aiSearchSetUp: boolean;
        };
      const view = `/company-knowledge/versions/${next.id}/extracted-text`;
      expect((await read(view)).aiSearchSetUp).toBe(false);
      expect((await read('/company-knowledge/documents')).aiSearchSetUp).toBe(
        false,
      );
      process.env.GEMINI_API_KEY = 'test-only';
      const body = await read(view);
      expect(body.aiSearchSetUp).toBe(true);
      expect(JSON.stringify(body)).not.toContain('test-only');
    } finally {
      if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previousKey;
    }
  });

  it('lets admins read documents but not change them, and denies everything to other roles', async () => {
    const created = await upload(
      '/company-knowledge/documents',
      'superAdmin',
      text('Company policy'),
      'policy.txt',
      'text/plain',
    ).expect(201);
    const documentId = created.body.id;
    const versionId = created.body.versions[0].id;

    // Admins get a read-only view: list, details and the original file.
    const list = (
      await get('/company-knowledge/documents', 'admin').expect(200)
    ).body as {
      items: { id: number }[];
      total: number;
      page: number;
      pageSize: number;
    };
    expect(list).toMatchObject({ page: 1, pageSize: 20 });
    expect(list.items.map((item) => item.id)).toContain(documentId);
    expect(list.total).toBe(await db.companyKnowledgeDocument.count());
    const second = (
      await get(
        '/company-knowledge/documents?pageSize=1&page=2',
        'admin',
      ).expect(200)
    ).body as typeof list;
    expect(second).toMatchObject({ total: list.total, page: 2, pageSize: 1 });
    await get('/company-knowledge/documents?cursor=e30', 'admin').expect(400);
    await get(`/company-knowledge/documents/${documentId}`, 'admin').expect(
      200,
    );
    await get(
      `/company-knowledge/versions/${versionId}/download`,
      'admin',
    ).expect(200);
    for (const role of ['admin', 'manager', 'agent', 'employee']) {
      const readable = role === 'admin' ? 200 : 403;
      await get('/company-knowledge/documents', role).expect(readable);
      await get(`/company-knowledge/documents/${documentId}`, role).expect(
        readable,
      );
      await upload(
        '/company-knowledge/documents',
        role,
        Buffer.from('Unauthorized'),
        'denied.txt',
        'text/plain',
      ).expect(403);
      await upload(
        `/company-knowledge/documents/${documentId}/versions`,
        role,
        Buffer.from('Unauthorized'),
        'denied.txt',
        'text/plain',
      ).expect(403);
    }
  });

  it('accepts PDF, TXT and Markdown, and rejects DOCX and invalid uploads', async () => {
    const accepted = [
      ['document.pdf', validPdf(), 'application/pdf'],
      ['plain.txt', text('plain text'), 'text/plain'],
      ['notes.md', text('# Notes'), 'text/markdown'],
    ] as const;
    for (const [filename, bytes, contentType] of accepted)
      await upload(
        '/company-knowledge/documents',
        'superAdmin',
        bytes,
        filename,
        contentType,
      ).expect(201);

    const malformedPdf = Buffer.from('%PDF-1.7\ntruncated');
    const invalidText = Buffer.from([0xff, 0xfe, 0x00]);
    const pdfBytes = validPdf();
    for (const [filename, bytes, contentType] of [
      [
        'document.docx',
        Buffer.from('DOCX is no longer supported'),
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ],
      ['broken.pdf', malformedPdf, 'application/pdf'],
      ['invalid.txt', invalidText, 'text/plain'],
      ['mismatch.txt', pdfBytes, 'text/plain'],
      ['mismatch.pdf', pdfBytes, 'text/plain'],
      ['unsupported.exe', Buffer.from('binary'), 'application/octet-stream'],
    ] as const)
      await upload(
        '/company-knowledge/documents',
        'superAdmin',
        bytes,
        filename,
        contentType,
      ).expect(400);
  });

  it('rejects uploads larger than 50 MiB while streaming request bytes', async () => {
    const oversized = Buffer.alloc(COMPANY_KNOWLEDGE_UPLOAD_LIMIT + 1, 0x61);
    const countBefore = await db.companyKnowledgeDocument.count();
    await upload(
      '/company-knowledge/documents',
      'superAdmin',
      oversized,
      'oversized.txt',
      'text/plain',
    ).expect(413);
    expect(await db.companyKnowledgeDocument.count()).toBe(countBefore);
  });

  it('cleans the knowledge namespace when database persistence fails', async () => {
    const countBefore = await db.companyKnowledgeDocument.count();
    // Fail every transaction for this upload: the processing worker also
    // uses transactions and could otherwise take a single mocked failure.
    const spy = jest
      .spyOn(db, '$transaction')
      .mockRejectedValue(new Error('simulated persistence failure'));
    await upload(
      '/company-knowledge/documents',
      'superAdmin',
      text('company policy'),
      'policy.txt',
      'text/plain',
    ).expect(500);
    spy.mockRestore();
    expect(await db.companyKnowledgeDocument.count()).toBe(countBefore);
    expect(await readdir(join(storageDir, 'company-knowledge'))).toEqual([]);
  });

  it('keeps company knowledge objects separate from ticket attachment objects', async () => {
    const ticketStorage = new LocalAttachmentStorage(storageDir);
    const ticketKey = randomUUID();
    const ticketBytes = Buffer.from('ticket attachment');
    await ticketStorage.put(ticketKey, ticketBytes);
    const uploaded = await upload(
      '/company-knowledge/documents',
      'superAdmin',
      Buffer.from('knowledge file'),
      'knowledge.txt',
      'text/plain',
    ).expect(201);
    const version = await db.companyKnowledgeDocumentVersion.findUniqueOrThrow({
      where: { id: uploaded.body.versions[0].id },
      select: { storageKey: true },
    });

    expect(await readFile(join(storageDir, ticketKey))).toEqual(ticketBytes);
    expect(
      await readFile(join(storageDir, 'company-knowledge', version.storageKey)),
    ).toEqual(Buffer.from('knowledge file'));
    await ticketStorage.remove(ticketKey);
  });

  it('restricts unknown-submission resolution to SUPER_ADMIN and records its audit fields', async () => {
    const uploaded = await upload(
      '/company-knowledge/documents',
      'superAdmin',
      text('Resolution audit fixture'),
      'resolution-audit.txt',
      'text/plain',
    ).expect(201);
    const versionId = uploaded.body.versions[0].id;
    await db.companyKnowledgeDocumentVersion.update({
      where: { id: versionId },
      data: {
        status: 'FAILED',
        processingWorkerId: null,
        processingLeaseToken: null,
        processingLeaseExpiresAt: null,
        processingError: 'Docling submission outcome is unknown.',
      },
    });
    const attempt = await db.companyKnowledgeDoclingAttempt.create({
      data: {
        versionId,
        attemptNumber: 1,
        state: 'SUBMISSION_UNKNOWN',
      },
    });
    const endpoint = `/company-knowledge/versions/${versionId}/docling-attempts/${attempt.id}/resolve-unknown`;

    await request(app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${token('admin')}`)
      .send({ reason: 'Confirmed no task was accepted.' })
      .expect(403);
    await request(app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${token('superAdmin')}`)
      .send({ reason: '   ' })
      .expect(400);

    await request(app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${token('superAdmin')}`)
      .send({ reason: '  Confirmed no task was accepted.  ' })
      .expect(201)
      .expect(({ body }) =>
        expect(body).toEqual({
          versionId,
          attemptId: attempt.id,
          state: 'ABANDONED',
        }),
      );

    const resolved = await db.companyKnowledgeDoclingAttempt.findUniqueOrThrow({
      where: { id: attempt.id },
    });
    expect(resolved).toMatchObject({
      state: 'ABANDONED',
      resolvedById: users.superAdmin.id,
      resolutionReason: 'Confirmed no task was accepted.',
    });
    expect(resolved.resolvedAt).toBeInstanceOf(Date);
    expect(
      await db.companyKnowledgeDocumentVersion.findUniqueOrThrow({
        where: { id: versionId },
        select: { status: true, processingError: true },
      }),
    ).toEqual({
      status: 'FAILED',
      processingError:
        'Docling submission was resolved. Explicitly retry to process this document.',
    });
    expect(
      await db.companyKnowledgeDoclingAttempt.count({
        where: { versionId },
      }),
    ).toBe(1);
  });
});
