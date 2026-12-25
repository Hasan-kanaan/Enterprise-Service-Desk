import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  CompanyKnowledgeVersionStatus,
  PrismaClient,
} from '../generated/prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { CompanyKnowledgeProcessingWorker } from '../src/company-knowledge/company-knowledge-processing.worker';
import { CompanyKnowledgeStatusGateway } from '../src/company-knowledge/company-knowledge-status.gateway';
import { CompanyKnowledgeStorage } from '../src/company-knowledge/company-knowledge.storage';
import { CompanyKnowledgeService } from '../src/company-knowledge/company-knowledge.service';
import { CompanyKnowledgeTextExtractionService } from '../src/company-knowledge/company-knowledge-text-extraction.service';
import { parseCompanyKnowledgeDoclingResult } from '../src/company-knowledge/company-knowledge-docling-result.dto';
import type { CompanyKnowledgeDoclingTaskPort } from '../src/company-knowledge/company-knowledge-docling-task.port';
import type { CompanyKnowledgeDoclingResult } from '../src/company-knowledge/company-knowledge-docling-result.dto';

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
};

type TestFixture = {
  userIds: number[];
  documentIds: number[];
  versionIds: number[];
};

type WorkerClaim = {
  id: number;
  storageKey: string;
  contentType: string;
  leaseToken: string;
};

type WorkerLeaseOperations = {
  renewLease(claim: WorkerClaim): Promise<boolean>;
  completeLegacy(claim: WorkerClaim, text: string): Promise<void>;
  failLegacy(claim: WorkerClaim): Promise<void>;
  failDoclingAttempt(
    claim: WorkerClaim,
    attemptId: number,
    taskId: string,
    error: string,
  ): Promise<void>;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function doclingResult(markdown: string): CompanyKnowledgeDoclingResult {
  return {
    markdown,
    structuredDocument: null,
    provenanceStatus: 'UNAVAILABLE',
    validationIssues: ['STRUCTURED_DOCUMENT_INVALID'],
  };
}

function mappedDoclingResult(
  markdown: string,
  includeUnverifiedTable = false,
): CompanyKnowledgeDoclingResult {
  const bbox = {
    l: 10,
    t: 10,
    r: 40,
    b: 20,
    coord_origin: 'TOPLEFT',
  };
  const jsonDocument = {
    schema_name: 'DoclingDocument',
    version: '1.0.0',
    name: 'integration-test',
    body: {
      self_ref: '#/body',
      children: [{ $ref: '#/texts/0' }],
    },
    texts: [
      {
        self_ref: '#/texts/0',
        parent: { $ref: '#/body' },
        label: 'text',
        text: markdown,
        orig: markdown,
        children: [],
        content_layer: 'body',
        prov: [
          {
            page_no: 1,
            charspan: [0, Array.from(markdown).length],
            bbox,
          },
        ],
      },
    ],
    tables: includeUnverifiedTable
      ? [
          {
            self_ref: '#/tables/0',
            parent: null,
            label: 'table',
            children: [],
            content_layer: 'body',
            prov: [{ page_no: 1, charspan: [1, 2], bbox }],
          },
        ]
      : [],
    pages: { '1': { page_no: 1, size: { width: 100, height: 100 } } },
  };
  return parseCompanyKnowledgeDoclingResult({
    md_content: markdown,
    json_content: jsonDocument,
  });
}

function figureDoclingResult(): CompanyKnowledgeDoclingResult {
  return parseCompanyKnowledgeDoclingResult({
    md_content: '<!-- image -->',
    json_content: {
      schema_name: 'DoclingDocument',
      version: '1.0.0',
      name: 'integration-test',
      body: { self_ref: '#/body', children: [{ $ref: '#/pictures/0' }] },
      pictures: [
        {
          self_ref: '#/pictures/0',
          parent: { $ref: '#/body' },
          label: 'picture',
          content_layer: 'body',
          prov: [
            {
              page_no: 1,
              charspan: [0, 0],
              bbox: { l: 10, t: 10, r: 40, b: 20, coord_origin: 'TOPLEFT' },
            },
          ],
          meta: { description: { text: 'A network diagram.' } },
        },
      ],
      pages: { '1': { page_no: 1, size: { width: 100, height: 100 } } },
    },
  });
}

const PAGE_ONE = '<!-- page:1 -->\n\n';

async function waitForStart(started: Promise<void>, operation: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      started,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timed out waiting for ${operation}`)),
          10_000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

describe('Company Knowledge processing worker (isolated PostgreSQL)', () => {
  jest.setTimeout(45_000);

  const schema = `knowledge_worker_${randomUUID().replaceAll('-', '')}`;
  let sql: Client | undefined;
  let db: PrismaClient | undefined;
  let schemaCreated = false;

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString)
      throw new Error(
        'TEST_DATABASE_URL is required for this integration test',
      );

    const url = new URL(connectionString);
    const databaseName = decodeURIComponent(url.pathname.slice(1));
    if (
      !url.pathname.endsWith('_test') ||
      !['localhost', '127.0.0.1', '::1'].includes(url.hostname)
    )
      throw new Error(
        'Company Knowledge integration tests require a local PostgreSQL database ending in _test',
      );

    sql = new Client({ connectionString });
    await sql.connect();
    const target = await sql.query<{ name: string; version: string }>(
      "SELECT current_database() AS name, current_setting('server_version_num') AS version",
    );
    if (target.rows[0]?.name !== databaseName)
      throw new Error(
        'Connected PostgreSQL database did not match TEST_DATABASE_URL',
      );
    if (!String(target.rows[0]?.version).startsWith('17'))
      throw new Error(
        'Company Knowledge integration test requires PostgreSQL 17',
      );
    console.log(
      `Company Knowledge integration target: PostgreSQL 17 database ${databaseName} (local isolated schema)`,
    );

    await sql.query(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
    await sql.query(`SET search_path TO "${schema}"`);
    await sql.query(
      `CREATE TABLE "User" ("id" SERIAL NOT NULL, "displayName" VARCHAR(100) NOT NULL DEFAULT 'Test user', CONSTRAINT "User_pkey" PRIMARY KEY ("id"))`,
    );

    for (const migration of [
      '20261127120000_company_knowledge_documents',
      '20261127230000_company_knowledge_processing_queue',
      '20261128000000_company_knowledge_processing_started_at',
      '20261201130000_company_knowledge_docling_attempts',
      '20261202215410_company_knowledge_provenance_schema',
      '20261203112543_company_knowledge_mapped_source_association_validation',
      '20261205120000_company_knowledge_editable_markdown',
      '20261205180000_company_knowledge_publication_and_chunks',
      '20261205220000_company_knowledge_embeddings',
      '20261224120000_document_audience',
    ]) {
      const migrationSql = readFileSync(
        join(__dirname, '../prisma/migrations', migration, 'migration.sql'),
        'utf8',
      );
      await sql.query(migrationSql);
    }

    url.searchParams.set('options', `-c search_path=${schema}`);
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }, { schema }),
    });
    await db.$connect();
  });

  afterAll(async () => {
    await db?.$disconnect();
    if (schemaCreated && sql)
      await sql.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await sql?.end();
  });

  function client() {
    if (!db) throw new Error('PostgreSQL test client was not initialized');
    return db;
  }

  function connection() {
    if (!sql) throw new Error('PostgreSQL connection was not initialized');
    return sql;
  }

  async function latestRevisionText(versionId: number) {
    const revision =
      await client().companyKnowledgeExtractionRevision.findFirst({
        where: { versionId },
        orderBy: { revisionNumber: 'desc' },
        select: { text: true },
      });
    return revision?.text ?? null;
  }

  async function createFixture() {
    const fixture: TestFixture = {
      userIds: [],
      documentIds: [],
      versionIds: [],
    };
    const inserted = await connection().query<{ id: number }>(
      'INSERT INTO "User" DEFAULT VALUES RETURNING "id"',
    );
    fixture.userIds.push(inserted.rows[0].id);
    return fixture;
  }

  async function createVersion(
    fixture: TestFixture,
    userId: number,
    options: {
      createdAt?: Date;
      status?: CompanyKnowledgeVersionStatus;
      workerId?: string;
      leaseToken?: string;
      leaseExpiresAt?: Date;
      processingStartedAt?: Date;
      contentType?: string;
    } = {},
  ) {
    const createdAt = options.createdAt ?? new Date();
    const document = await client().companyKnowledgeDocument.create({
      data: {
        title: `worker-test-${randomUUID()}`,
        createdAt,
      },
    });
    fixture.documentIds.push(document.id);
    const version = await client().companyKnowledgeDocumentVersion.create({
      data: {
        documentId: document.id,
        versionNumber: 1,
        uploadedById: userId,
        originalName: 'queue-test.txt',
        contentType: options.contentType ?? 'text/plain',
        byteSize: 1,
        sha256: 'a'.repeat(64),
        storageKey: randomUUID(),
        status: options.status ?? CompanyKnowledgeVersionStatus.UPLOADED,
        processingWorkerId: options.workerId,
        processingLeaseToken: options.leaseToken,
        processingLeaseExpiresAt: options.leaseExpiresAt,
        processingStartedAt: options.processingStartedAt,
        createdAt,
      },
      select: { id: true, storageKey: true },
    });
    fixture.versionIds.push(version.id);
    return version;
  }

  async function cleanupFixture(fixture: TestFixture) {
    if (fixture.versionIds.length > 0) {
      const revisionCount =
        await client().companyKnowledgeExtractionRevision.count({
          where: { versionId: { in: fixture.versionIds } },
        });
      if (revisionCount > 0) return;
      await client().companyKnowledgeDocumentVersion.deleteMany({
        where: { id: { in: fixture.versionIds } },
      });
    }
    if (fixture.documentIds.length > 0)
      await client().companyKnowledgeDocument.deleteMany({
        where: { id: { in: fixture.documentIds } },
      });
    if (fixture.userIds.length > 0)
      await connection().query(
        'DELETE FROM "User" WHERE "id" = ANY($1::integer[])',
        [fixture.userIds],
      );
  }

  it('persists local text revisions with identity provenance', async () => {
    const fixture = await createFixture();
    let worker: CompanyKnowledgeProcessingWorker | undefined;
    try {
      const text = 'Policy text 😀\n';
      const version = await createVersion(fixture, fixture.userIds[0]);
      worker = makeWorker(() => Promise.resolve(text));
      await runWorker(worker);

      const revision =
        await client().companyKnowledgeExtractionRevision.findUniqueOrThrow({
          where: {
            versionId_revisionNumber: {
              versionId: version.id,
              revisionNumber: 1,
            },
          },
        });
      expect(revision).toMatchObject({
        text,
        sourceSha256: 'a'.repeat(64),
        extractorVersion: 'company-knowledge-local-text-v1',
        normalizationVersion: 'identity-v1',
        projectionVersion: 'not-applicable-v1',
        provenanceStatus: 'VERIFIED',
      });

      const spans = await client().companyKnowledgeRevisionSourceSpan.findMany({
        where: { revisionId: revision.id },
        orderBy: { ordinal: 'asc' },
      });
      expect(spans).toHaveLength(1);
      expect(spans[0]).toMatchObject({
        sourceKind: 'TEXT_FILE',
        coordinateSystem: 'REVISION_UTF16',
        sourceCharStart: 0,
        sourceCharEnd: text.length,
        revisionStartUtf16: 0,
        revisionEndUtf16: text.length,
        mappingStatus: 'VERIFIED',
      });
      expect(
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: { status: true },
        }),
      ).toEqual({ status: CompanyKnowledgeVersionStatus.READY_FOR_REVIEW });
      await expect(
        makeService().extractedText(version.id),
      ).resolves.toMatchObject({
        revisionNumber: 1,
        text,
        provenanceStatus: 'VERIFIED',
        figures: [],
      });
    } finally {
      await worker?.onModuleDestroy();
      await cleanupFixture(fixture);
    }
  });

  it('persists local PDF text without fabricated provenance', async () => {
    const fixture = await createFixture();
    let worker: CompanyKnowledgeProcessingWorker | undefined;
    try {
      const version = await createVersion(fixture, fixture.userIds[0], {
        contentType: 'application/pdf',
      });
      worker = makeWorker(() => Promise.resolve('PDF extracted text'));
      await runWorker(worker);

      const revision =
        await client().companyKnowledgeExtractionRevision.findUniqueOrThrow({
          where: {
            versionId_revisionNumber: {
              versionId: version.id,
              revisionNumber: 1,
            },
          },
        });
      expect(revision).toMatchObject({
        text: 'PDF extracted text',
        extractorVersion: 'company-knowledge-local-pdf-text-v1',
        provenanceStatus: 'UNAVAILABLE',
      });
      expect(
        await client().companyKnowledgeRevisionSourceSpan.count({
          where: { revision: { versionId: version.id } },
        }),
      ).toBe(0);
      await expect(
        makeService().extractedText(version.id),
      ).resolves.toMatchObject({
        text: 'PDF extracted text',
        provenanceStatus: 'UNAVAILABLE',
        figures: [],
      });
      expect(
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: { status: true },
        }),
      ).toEqual({ status: CompanyKnowledgeVersionStatus.READY_FOR_REVIEW });
    } finally {
      await worker?.onModuleDestroy();
      await cleanupFixture(fixture);
    }
  });

  it('numbers later revisions from the existing maximum and updates the legacy text row', async () => {
    const fixture = await createFixture();
    const workers: CompanyKnowledgeProcessingWorker[] = [];
    try {
      const version = await createVersion(fixture, fixture.userIds[0]);
      const firstWorker = makeWorker(() => Promise.resolve('first extraction'));
      workers.push(firstWorker);
      await runWorker(firstWorker);

      const firstRevision =
        await client().companyKnowledgeExtractionRevision.findUniqueOrThrow({
          where: {
            versionId_revisionNumber: {
              versionId: version.id,
              revisionNumber: 1,
            },
          },
        });
      await client().companyKnowledgeExtractionRevision.create({
        data: {
          versionId: version.id,
          revisionNumber: 2,
          text: 'another prior immutable revision',
          sourceSha256: 'a'.repeat(64),
          extractorVersion: 'test-existing-revision',
          normalizationVersion: 'identity-v1',
          projectionVersion: 'not-applicable-v1',
          provenanceStatus: 'UNAVAILABLE',
        },
      });

      await client().companyKnowledgeDocumentVersion.update({
        where: { id: version.id },
        data: { status: CompanyKnowledgeVersionStatus.FAILED },
      });
      await expect(makeService().retry(version.id)).resolves.toEqual({
        versionId: version.id,
        status: 'UPLOADED',
      });
      const nextWorker = makeWorker(() => Promise.resolve('second extraction'));
      workers.push(nextWorker);
      await runWorker(nextWorker);

      const revisions =
        await client().companyKnowledgeExtractionRevision.findMany({
          where: { versionId: version.id },
          orderBy: { revisionNumber: 'asc' },
        });
      expect(
        revisions.map(({ revisionNumber, text }) => [revisionNumber, text]),
      ).toEqual([
        [1, 'first extraction'],
        [2, 'another prior immutable revision'],
        [3, 'second extraction'],
      ]);
      expect(revisions[0]).toMatchObject({
        id: firstRevision.id,
        text: 'first extraction',
      });
      await expect(
        makeService().extractedText(version.id),
      ).resolves.toMatchObject({
        revisionNumber: 3,
        text: 'second extraction',
        figures: [],
      });
    } finally {
      await Promise.all(workers.map((worker) => worker.onModuleDestroy()));
      await cleanupFixture(fixture);
    }
  });

  it('persists fully mapped Docling provenance with exact astral Unicode UTF-16 offsets', async () => {
    const fixture = await createFixture();
    let worker: CompanyKnowledgeProcessingWorker | undefined;
    try {
      const markdown = 'Text 😀';
      const version = await createVersion(fixture, fixture.userIds[0], {
        contentType: 'application/pdf',
      });
      const getResult = jest
        .fn()
        .mockResolvedValue(mappedDoclingResult(markdown));
      const port: CompanyKnowledgeDoclingTaskPort = {
        submit: jest.fn().mockResolvedValue('mapped-task'),
        poll: jest.fn().mockResolvedValue('SUCCEEDED'),
        getResult,
      };
      worker = makeWorker(jest.fn(), port);
      await runWorker(worker);

      const revision =
        await client().companyKnowledgeExtractionRevision.findUniqueOrThrow({
          where: {
            versionId_revisionNumber: {
              versionId: version.id,
              revisionNumber: 1,
            },
          },
        });
      expect(revision).toMatchObject({
        text: `${PAGE_ONE}${markdown}`,
        provenanceStatus: 'VERIFIED',
        projectionVersion: 'docling-markdown-writer-v1',
      });
      const span =
        await client().companyKnowledgeRevisionSourceSpan.findFirstOrThrow({
          where: { revisionId: revision.id },
        });
      expect(span).toMatchObject({
        sourceKind: 'DOCLING_ITEM',
        coordinateSystem: 'DOCLING_ITEM_CODEPOINT',
        sourceItemRef: '#/texts/0',
        sourceCharStart: 0,
        sourceCharEnd: Array.from(markdown).length,
        revisionStartUtf16: PAGE_ONE.length,
        revisionEndUtf16: PAGE_ONE.length + markdown.length,
        mappingStatus: 'VERIFIED',
      });
      expect(
        await client().companyKnowledgeDoclingAttempt.findFirstOrThrow({
          where: { versionId: version.id },
        }),
      ).toMatchObject({
        state: 'COMPLETED',
        doclingTaskId: 'mapped-task',
      });
      await expect(
        makeService().extractedText(version.id),
      ).resolves.toMatchObject({ text: `${PAGE_ONE}${markdown}` });
      expect(getResult).toHaveBeenCalledWith('mapped-task');
    } finally {
      await worker?.onModuleDestroy();
      await cleanupFixture(fixture);
    }
  });

  it('persists out-of-reading-order Docling provenance as unverified and partial', async () => {
    const fixture = await createFixture();
    let worker: CompanyKnowledgeProcessingWorker | undefined;
    try {
      const markdown = 'A😀B';
      const version = await createVersion(fixture, fixture.userIds[0], {
        contentType: 'application/pdf',
      });
      const port: CompanyKnowledgeDoclingTaskPort = {
        submit: jest.fn().mockResolvedValue('partial-task'),
        poll: jest.fn().mockResolvedValue('SUCCEEDED'),
        getResult: jest
          .fn()
          .mockResolvedValue(mappedDoclingResult(markdown, true)),
      };
      worker = makeWorker(jest.fn(), port);
      await runWorker(worker);

      const revision =
        await client().companyKnowledgeExtractionRevision.findUniqueOrThrow({
          where: {
            versionId_revisionNumber: {
              versionId: version.id,
              revisionNumber: 1,
            },
          },
        });
      expect(revision).toMatchObject({
        text: `${PAGE_ONE}${markdown}`,
        provenanceStatus: 'PARTIAL',
      });
      const spans = await client().companyKnowledgeRevisionSourceSpan.findMany({
        where: { revisionId: revision.id },
        orderBy: { ordinal: 'asc' },
      });
      expect(spans).toHaveLength(2);
      expect(spans[0]).toMatchObject({
        sourceItemRef: '#/texts/0',
        sourceCharStart: 0,
        sourceCharEnd: 3,
        revisionStartUtf16: PAGE_ONE.length,
        revisionEndUtf16: PAGE_ONE.length + 4,
        mappingStatus: 'VERIFIED',
      });
      expect(spans[1]).toMatchObject({
        sourceItemRef: '#/tables/0',
        sourceCharStart: 1,
        sourceCharEnd: 2,
        revisionStartUtf16: null,
        revisionEndUtf16: null,
        mappingStatus: 'UNVERIFIED',
      });
    } finally {
      await worker?.onModuleDestroy();
      await cleanupFixture(fixture);
    }
  });

  it('validates mapped and unmapped chunk source associations in PostgreSQL', async () => {
    const fixture = await createFixture();
    const userId = fixture.userIds[0];
    const version = await createVersion(fixture, userId, {
      status: CompanyKnowledgeVersionStatus.READY_FOR_REVIEW,
    });
    const revision = await client().companyKnowledgeExtractionRevision.create({
      data: {
        versionId: version.id,
        revisionNumber: 1,
        text: '0123456789abcdefghij',
        sourceSha256: 'a'.repeat(64),
        extractorVersion: 'test',
        normalizationVersion: 'test',
        projectionVersion: 'test',
        provenanceStatus: 'VERIFIED',
      },
    });
    const sourceSpan = await client().companyKnowledgeRevisionSourceSpan.create(
      {
        data: {
          revisionId: revision.id,
          ordinal: 1,
          sourceKind: 'DOCLING_ITEM',
          coordinateSystem: 'DOCLING_ITEM_CODEPOINT',
          sourceItemRef: 'item-1',
          sourceCharStart: 0,
          sourceCharEnd: 10,
          revisionStartUtf16: 10,
          revisionEndUtf16: 20,
          pageNumber: 1,
          mappingStatus: 'VERIFIED',
        },
      },
    );
    const run = await client().companyKnowledgeChunkingRun.create({
      data: {
        revisionId: revision.id,
        algorithm: 'test',
        algorithmVersion: '1',
        configurationHash: 'b'.repeat(64),
      },
    });
    const chunk = await client().companyKnowledgeChunk.create({
      data: {
        runId: run.id,
        revisionId: revision.id,
        ordinal: 1,
        startUtf16: 10,
        endUtf16: 20,
        text: 'abcdefghij',
      },
    });

    const mapped = {
      chunkId: chunk.id,
      revisionId: revision.id,
      sourceSpanId: sourceSpan.id,
      startUtf16: 12,
      endUtf16: 16,
      sourceCharStart: 2,
      sourceCharEnd: 6,
      mappingStatus: 'MAPPED' as const,
    };

    await expect(
      client().companyKnowledgeChunkSourceAssociation.create({
        data: { ...mapped, ordinal: 1 },
      }),
    ).resolves.toMatchObject({ mappingStatus: 'MAPPED' });

    const unverifiedSpan =
      await client().companyKnowledgeRevisionSourceSpan.create({
        data: {
          revisionId: revision.id,
          ordinal: 2,
          sourceKind: 'DOCLING_ITEM',
          coordinateSystem: 'DOCLING_ITEM_CODEPOINT',
          sourceItemRef: 'item-unverified',
          sourceCharStart: 0,
          sourceCharEnd: 1,
          mappingStatus: 'UNVERIFIED',
        },
      });
    await expect(
      client().companyKnowledgeChunkSourceAssociation.create({
        data: {
          ...mapped,
          ordinal: 8,
          sourceSpanId: unverifiedSpan.id,
          sourceCharStart: 0,
          sourceCharEnd: 1,
        },
      }),
    ).rejects.toThrow();

    await expect(
      client().companyKnowledgeChunkSourceAssociation.create({
        data: { ...mapped, ordinal: 2, sourceCharStart: null },
      }),
    ).rejects.toThrow();

    await expect(
      client().companyKnowledgeChunkSourceAssociation.create({
        data: { ...mapped, ordinal: 3, sourceCharEnd: null },
      }),
    ).rejects.toThrow();

    await expect(
      client().companyKnowledgeChunkSourceAssociation.create({
        data: { ...mapped, ordinal: 4, startUtf16: 9, endUtf16: 12 },
      }),
    ).rejects.toThrow();

    await expect(
      client().companyKnowledgeChunkSourceAssociation.create({
        data: {
          ...mapped,
          ordinal: 5,
          sourceCharStart: 8,
          sourceCharEnd: 11,
        },
      }),
    ).rejects.toThrow();

    for (const [ordinal, mappingStatus] of [
      [6, 'UNMAPPED'],
      [7, 'UNVERIFIED'],
    ] as const) {
      await expect(
        client().companyKnowledgeChunkSourceAssociation.create({
          data: {
            chunkId: chunk.id,
            revisionId: revision.id,
            ordinal,
            startUtf16: 12,
            endUtf16: 16,
            mappingStatus,
            unmappedReason: 'No verified source mapping',
          },
        }),
      ).resolves.toMatchObject({ mappingStatus });
    }
  });

  it('enforces append-only revision and source-span constraints in PostgreSQL', async () => {
    const fixture = await createFixture();
    try {
      const version = await createVersion(fixture, fixture.userIds[0], {
        status: CompanyKnowledgeVersionStatus.READY_FOR_REVIEW,
      });
      const revision = await client().companyKnowledgeExtractionRevision.create(
        {
          data: {
            versionId: version.id,
            revisionNumber: 1,
            text: 'Immutable text',
            sourceSha256: 'a'.repeat(64),
            extractorVersion: 'test',
            normalizationVersion: 'test',
            projectionVersion: 'test',
            provenanceStatus: 'PARTIAL',
          },
        },
      );
      const span = await client().companyKnowledgeRevisionSourceSpan.create({
        data: {
          revisionId: revision.id,
          ordinal: 1,
          sourceKind: 'DOCLING_ITEM',
          coordinateSystem: 'DOCLING_ITEM_CODEPOINT',
          sourceItemRef: '#/tables/0',
          sourceCharStart: 2,
          sourceCharEnd: 4,
          mappingStatus: 'UNVERIFIED',
        },
      });

      await expect(
        client().companyKnowledgeExtractionRevision.update({
          where: { id: revision.id },
          data: { text: 'Mutated text' },
        }),
      ).rejects.toThrow();
      await expect(
        client().companyKnowledgeExtractionRevision.delete({
          where: { id: revision.id },
        }),
      ).rejects.toThrow();
      await expect(
        client().companyKnowledgeRevisionSourceSpan.update({
          where: { id: span.id },
          data: { sourceCharEnd: 5 },
        }),
      ).rejects.toThrow();
      await expect(
        client().companyKnowledgeRevisionSourceSpan.delete({
          where: { id: span.id },
        }),
      ).rejects.toThrow();

      await expect(
        client().companyKnowledgeExtractionRevision.findUniqueOrThrow({
          where: { id: revision.id },
        }),
      ).resolves.toMatchObject({ text: 'Immutable text' });
      await expect(
        client().companyKnowledgeRevisionSourceSpan.findUniqueOrThrow({
          where: { id: span.id },
        }),
      ).resolves.toMatchObject({
        sourceCharStart: 2,
        sourceCharEnd: 4,
        mappingStatus: 'UNVERIFIED',
      });
    } finally {
      await cleanupFixture(fixture);
    }
  });

  function makeWorker(
    extract: (storageKey: string, contentType: string) => Promise<string>,
    doclingTasks?: CompanyKnowledgeDoclingTaskPort,
  ) {
    const extraction = new CompanyKnowledgeTextExtractionService({
      stream: jest.fn(),
    } as unknown as CompanyKnowledgeStorage);
    jest.spyOn(extraction, 'extract').mockImplementation(extract);
    return new CompanyKnowledgeProcessingWorker(
      client() as unknown as PrismaService,
      extraction,
      {
        emitStatus: () => Promise.resolve(),
      } as unknown as CompanyKnowledgeStatusGateway,
      doclingTasks,
    );
  }

  function makeService() {
    return new CompanyKnowledgeService(
      client() as unknown as PrismaService,
      {} as CompanyKnowledgeStorage,
      {
        emitStatus: () => Promise.resolve(),
      } as unknown as CompanyKnowledgeStatusGateway,
      { enabled: true } as never,
    );
  }

  function leaseOperations(worker: CompanyKnowledgeProcessingWorker) {
    return worker as unknown as WorkerLeaseOperations;
  }

  function runWorker(worker: CompanyKnowledgeProcessingWorker) {
    const running = worker.trigger();
    if (!running) throw new Error('Worker did not start its queue cycle');
    return running;
  }

  it('claims concurrent FIFO jobs once and atomically persists complete extracted text', async () => {
    const fixture = await createFixture();
    const controls = new Map<
      string,
      { started: Deferred<void>; result: Deferred<string> }
    >();
    const claimedStorageKeys: string[] = [];
    const workers: CompanyKnowledgeProcessingWorker[] = [];
    const running: Promise<void>[] = [];
    try {
      const userId = fixture.userIds[0];
      const oldest = await createVersion(fixture, userId, {
        createdAt: new Date('2025-01-01T00:00:00.000Z'),
      });
      const next = await createVersion(fixture, userId, {
        createdAt: new Date('2025-01-02T00:00:00.000Z'),
      });
      for (const version of [oldest, next])
        controls.set(version.storageKey, {
          started: deferred<void>(),
          result: deferred<string>(),
        });

      const extraction = (storageKey: string) => {
        const control = controls.get(storageKey);
        if (!control)
          throw new Error('Worker claimed an unexpected test version');
        claimedStorageKeys.push(storageKey);
        control.started.resolve(undefined);
        return control.result.promise;
      };
      workers.push(makeWorker(extraction), makeWorker(extraction));
      running.push(runWorker(workers[0]), runWorker(workers[1]));

      await Promise.all(
        Array.from(controls.values(), ({ started }) =>
          waitForStart(started.promise, 'both concurrent claims'),
        ),
      );
      expect(claimedStorageKeys).toEqual([oldest.storageKey, next.storageKey]);

      const claimedVersions =
        await client().companyKnowledgeDocumentVersion.findMany({
          where: { id: { in: [oldest.id, next.id] } },
          select: { id: true, status: true, processingWorkerId: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
      expect(claimedVersions.map((row) => row.status)).toEqual([
        CompanyKnowledgeVersionStatus.PROCESSING,
        CompanyKnowledgeVersionStatus.PROCESSING,
      ]);
      expect(
        new Set(claimedVersions.map((row) => row.processingWorkerId)).size,
      ).toBe(2);

      for (const [storageKey, control] of controls)
        control.result.resolve(`complete text for ${storageKey}`);
      await Promise.all(running);

      const completed = await client().companyKnowledgeDocumentVersion.findMany(
        {
          where: { id: { in: [oldest.id, next.id] } },
          select: { id: true, status: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      );
      expect(completed.map((row) => row.status)).toEqual([
        CompanyKnowledgeVersionStatus.READY_FOR_REVIEW,
        CompanyKnowledgeVersionStatus.READY_FOR_REVIEW,
      ]);
      expect([
        await latestRevisionText(oldest.id),
        await latestRevisionText(next.id),
      ]).toEqual([
        `complete text for ${oldest.storageKey}`,
        `complete text for ${next.storageKey}`,
      ]);
    } finally {
      for (const control of controls.values())
        control.result.resolve('test cleanup');
      await Promise.allSettled(running);
      await Promise.all(workers.map((worker) => worker.onModuleDestroy()));
      await cleanupFixture(fixture);
    }
  });

  it('preserves the original processing start time when another worker recovers an expired lease', async () => {
    const fixture = await createFixture();
    const startedAt = new Date(Date.now() - 120_000);
    const extractionResult = deferred<string>();
    const extractionStarted = deferred<void>();
    let worker: CompanyKnowledgeProcessingWorker | undefined;
    let running: Promise<void> | undefined;
    try {
      const version = await createVersion(fixture, fixture.userIds[0], {
        status: CompanyKnowledgeVersionStatus.PROCESSING,
        workerId: randomUUID(),
        leaseToken: randomUUID(),
        leaseExpiresAt: new Date(Date.now() - 60_000),
        processingStartedAt: startedAt,
      });
      worker = makeWorker(async () => {
        extractionStarted.resolve(undefined);
        return extractionResult.promise;
      });
      running = runWorker(worker);
      await waitForStart(extractionStarted.promise, 'the recovered claim');

      const recovered =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: {
            status: true,
            processingWorkerId: true,
            processingStartedAt: true,
          },
        });
      expect(recovered.status).toBe(CompanyKnowledgeVersionStatus.PROCESSING);
      expect(recovered.processingStartedAt).toEqual(startedAt);

      extractionResult.resolve('recovered document text');
      await running;
      const completed =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: { status: true, processingStartedAt: true },
        });
      expect(completed.status).toBe(
        CompanyKnowledgeVersionStatus.READY_FOR_REVIEW,
      );
      expect(completed.processingStartedAt).toEqual(startedAt);
    } finally {
      extractionResult.resolve('test cleanup');
      await running;
      await worker?.onModuleDestroy();
      await cleanupFixture(fixture);
    }
  });

  it('recovers an expired lease and rejects stale renew, complete, and fail mutations', async () => {
    const fixture = await createFixture();
    const oldResult = deferred<string>();
    const newResult = deferred<string>();
    const oldStarted = deferred<void>();
    const newStarted = deferred<void>();
    const workers: CompanyKnowledgeProcessingWorker[] = [];
    const running: Promise<void>[] = [];
    try {
      const version = await createVersion(fixture, fixture.userIds[0]);
      const oldWorker = makeWorker(async () => {
        oldStarted.resolve(undefined);
        return oldResult.promise;
      });
      const newWorker = makeWorker(async () => {
        newStarted.resolve(undefined);
        return newResult.promise;
      });
      workers.push(oldWorker, newWorker);
      const oldRun = runWorker(oldWorker);
      running.push(oldRun);
      await waitForStart(oldStarted.promise, 'the original claim');

      const oldClaim =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: { processingWorkerId: true, processingLeaseToken: true },
        });
      if (!oldClaim.processingWorkerId || !oldClaim.processingLeaseToken)
        throw new Error(
          'Expected the original worker to own a processing lease',
        );

      await client().companyKnowledgeDocumentVersion.update({
        where: { id: version.id },
        data: {
          processingLeaseExpiresAt: new Date(Date.now() - 60_000),
        },
      });
      const newRun = runWorker(newWorker);
      running.push(newRun);
      await waitForStart(newStarted.promise, 'the recovered claim');

      const newClaim =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: {
            status: true,
            processingWorkerId: true,
            processingLeaseToken: true,
            processingLeaseExpiresAt: true,
          },
        });
      expect(newClaim.status).toBe(CompanyKnowledgeVersionStatus.PROCESSING);
      expect(newClaim.processingWorkerId).not.toBe(oldClaim.processingWorkerId);
      expect(newClaim.processingLeaseToken).not.toBe(
        oldClaim.processingLeaseToken,
      );
      expect(newClaim.processingLeaseExpiresAt!.getTime()).toBeGreaterThan(
        Date.now(),
      );

      const staleClaim: WorkerClaim = {
        id: version.id,
        storageKey: version.storageKey,
        contentType: 'text/plain',
        leaseToken: oldClaim.processingLeaseToken,
      };
      expect(await leaseOperations(oldWorker).renewLease(staleClaim)).toBe(
        false,
      );
      await leaseOperations(oldWorker).completeLegacy(
        staleClaim,
        'stale extracted text',
      );
      await leaseOperations(oldWorker).failLegacy(staleClaim);

      oldResult.reject(new Error('stale extraction failure'));
      await oldRun;
      const afterStaleFailure =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: { status: true, processingLeaseToken: true },
        });
      expect(afterStaleFailure).toEqual({
        status: CompanyKnowledgeVersionStatus.PROCESSING,
        processingLeaseToken: newClaim.processingLeaseToken,
      });
      expect(
        await client().companyKnowledgeExtractionRevision.count({
          where: { versionId: version.id },
        }),
      ).toBe(0);
      expect(
        await client().companyKnowledgeRevisionSourceSpan.count({
          where: { revision: { versionId: version.id } },
        }),
      ).toBe(0);

      newResult.resolve('current worker complete text');
      await newRun;
      const completed =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: { status: true },
        });
      const extracted = await latestRevisionText(version.id);
      expect(completed.status).toBe(
        CompanyKnowledgeVersionStatus.READY_FOR_REVIEW,
      );
      expect(extracted).toBe('current worker complete text');
      expect(
        await client().companyKnowledgeExtractionRevision.count({
          where: { versionId: version.id },
        }),
      ).toBe(1);
    } finally {
      oldResult.resolve('test cleanup');
      newResult.resolve('test cleanup');
      await Promise.allSettled(running);
      await Promise.all(workers.map((worker) => worker.onModuleDestroy()));
      await cleanupFixture(fixture);
    }
  });

  it.each([
    'revision creation',
    'source-span creation',
    'figure creation',
    'attempt completion',
    'final version transition',
  ] as const)(
    'rolls back all Docling completion writes when PostgreSQL rejects %s',
    async (failurePoint) => {
      const fixture = await createFixture();
      const workers: CompanyKnowledgeProcessingWorker[] = [];
      const triggerSuffix = randomUUID().replaceAll('-', '').slice(0, 10);
      const triggerName = `ck_rollback_${triggerSuffix}`;
      const functionName = `${triggerName}_fn`;
      let triggerTable:
        | 'CompanyKnowledgeExtractionRevision'
        | 'CompanyKnowledgeRevisionSourceSpan'
        | 'CompanyKnowledgeFigure'
        | 'CompanyKnowledgeDoclingAttempt'
        | 'CompanyKnowledgeDocumentVersion'
        | undefined;
      let functionCreated = false;
      let triggerCreated = false;
      try {
        const version = await createVersion(fixture, fixture.userIds[0], {
          contentType: 'application/pdf',
        });
        const failure = {
          'revision creation': {
            table: 'CompanyKnowledgeExtractionRevision' as const,
            event: 'INSERT',
            condition: `NEW."versionId" = ${version.id}`,
          },
          'source-span creation': {
            table: 'CompanyKnowledgeRevisionSourceSpan' as const,
            event: 'INSERT',
            condition: 'TRUE',
          },
          'figure creation': {
            table: 'CompanyKnowledgeFigure' as const,
            event: 'INSERT',
            condition: 'TRUE',
          },
          'attempt completion': {
            table: 'CompanyKnowledgeDoclingAttempt' as const,
            event: 'UPDATE',
            condition: `NEW."versionId" = ${version.id} AND NEW."state" = 'COMPLETED'`,
          },
          'final version transition': {
            table: 'CompanyKnowledgeDocumentVersion' as const,
            event: 'UPDATE',
            condition: `NEW."id" = ${version.id} AND NEW."status" = 'READY_FOR_REVIEW'`,
          },
        }[failurePoint];
        triggerTable = failure.table;
        await connection().query(
          `CREATE FUNCTION "${functionName}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${failure.condition} THEN RAISE EXCEPTION 'Injected ${failurePoint} failure'; END IF; RETURN NEW; END $$`,
        );
        functionCreated = true;
        await connection().query(
          `CREATE TRIGGER "${triggerName}" BEFORE ${failure.event} ON "${failure.table}" FOR EACH ROW EXECUTE FUNCTION "${functionName}"()`,
        );
        triggerCreated = true;

        const getResult = jest
          .fn()
          .mockResolvedValue(
            failurePoint === 'figure creation'
              ? figureDoclingResult()
              : mappedDoclingResult('Rollback 😀'),
          );
        const port: CompanyKnowledgeDoclingTaskPort = {
          submit: jest.fn().mockResolvedValue('rollback-test-task'),
          poll: jest.fn().mockResolvedValue('SUCCEEDED'),
          getResult,
        };
        const worker = makeWorker(jest.fn(), port);
        workers.push(worker);
        await runWorker(worker);

        expect(getResult).toHaveBeenCalledWith('rollback-test-task');
        expect(
          await client().companyKnowledgeExtractionRevision.count({
            where: { versionId: version.id },
          }),
        ).toBe(0);
        expect(
          await client().companyKnowledgeRevisionSourceSpan.count({
            where: { revision: { versionId: version.id } },
          }),
        ).toBe(0);
        expect(
          await client().companyKnowledgeDoclingAttempt.findFirstOrThrow({
            where: { versionId: version.id },
          }),
        ).toMatchObject({
          state: 'SUBMITTED',
          doclingTaskId: 'rollback-test-task',
          completedAt: null,
        });
        const persistedVersion =
          await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
            where: { id: version.id },
            select: {
              status: true,
              processingWorkerId: true,
              processingLeaseToken: true,
              processingLeaseExpiresAt: true,
            },
          });
        expect(persistedVersion.status).toBe(
          CompanyKnowledgeVersionStatus.PROCESSING,
        );
        expect(persistedVersion.processingWorkerId).not.toBeNull();
        expect(persistedVersion.processingLeaseToken).not.toBeNull();
        expect(
          persistedVersion.processingLeaseExpiresAt!.getTime(),
        ).toBeGreaterThan(Date.now());
      } finally {
        if (triggerCreated && triggerTable)
          await connection().query(
            `DROP TRIGGER IF EXISTS "${triggerName}" ON "${triggerTable}"`,
          );
        if (functionCreated)
          await connection().query(
            `DROP FUNCTION IF EXISTS "${functionName}"()`,
          );
        await Promise.all(workers.map((worker) => worker.onModuleDestroy()));
        await cleanupFixture(fixture);
      }
    },
  );

  it('rejects stale Docling terminal failure after another worker reclaims the lease', async () => {
    const fixture = await createFixture();
    const stalePoll = deferred<'PENDING' | 'SUCCEEDED' | 'FAILED'>();
    const currentPoll = deferred<'PENDING' | 'SUCCEEDED' | 'FAILED'>();
    const stalePollStarted = deferred<void>();
    const currentPollStarted = deferred<void>();
    const workers: CompanyKnowledgeProcessingWorker[] = [];
    const running: Promise<void>[] = [];
    try {
      const version = await createVersion(fixture, fixture.userIds[0], {
        contentType: 'application/pdf',
      });
      const stalePort: CompanyKnowledgeDoclingTaskPort = {
        submit: jest.fn().mockResolvedValue('stale-failure-task'),
        poll: jest.fn(() => {
          stalePollStarted.resolve(undefined);
          return stalePoll.promise;
        }),
        getResult: jest
          .fn()
          .mockResolvedValue(doclingResult('# stale Markdown')),
      };
      const staleWorker = makeWorker(jest.fn(), stalePort);
      workers.push(staleWorker);
      const staleRun = runWorker(staleWorker);
      running.push(staleRun);
      await waitForStart(stalePollStarted.promise, 'the stale Docling poll');

      const staleOwnership =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: { processingWorkerId: true, processingLeaseToken: true },
        });
      if (
        !staleOwnership.processingWorkerId ||
        !staleOwnership.processingLeaseToken
      )
        throw new Error('Expected the original Docling worker lease');
      const persistedAttempt =
        await client().companyKnowledgeDoclingAttempt.findFirstOrThrow({
          where: { versionId: version.id },
        });
      expect(persistedAttempt).toMatchObject({
        state: 'SUBMITTED',
        doclingTaskId: 'stale-failure-task',
      });

      await client().companyKnowledgeDocumentVersion.update({
        where: { id: version.id },
        data: {
          processingLeaseExpiresAt: new Date(Date.now() - 60_000),
        },
      });

      const currentPort: CompanyKnowledgeDoclingTaskPort = {
        submit: jest.fn(),
        poll: jest.fn(() => {
          currentPollStarted.resolve(undefined);
          return currentPoll.promise;
        }),
        getResult: jest
          .fn()
          .mockResolvedValue(doclingResult('# current Markdown')),
      };
      const currentWorker = makeWorker(jest.fn(), currentPort);
      workers.push(currentWorker);
      const currentRun = runWorker(currentWorker);
      running.push(currentRun);
      await waitForStart(
        currentPollStarted.promise,
        'the reclaimed Docling poll',
      );

      const currentOwnership =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: {
            status: true,
            processingWorkerId: true,
            processingLeaseToken: true,
            processingLeaseExpiresAt: true,
          },
        });
      expect(currentOwnership.status).toBe(
        CompanyKnowledgeVersionStatus.PROCESSING,
      );
      expect(currentOwnership.processingWorkerId).not.toBe(
        staleOwnership.processingWorkerId,
      );
      expect(currentOwnership.processingLeaseToken).not.toBe(
        staleOwnership.processingLeaseToken,
      );

      await leaseOperations(staleWorker).failDoclingAttempt(
        {
          id: version.id,
          storageKey: version.storageKey,
          contentType: 'application/pdf',
          leaseToken: staleOwnership.processingLeaseToken,
        },
        persistedAttempt.id,
        'stale-failure-task',
        'Injected stale-worker failure',
      );

      const afterStaleFailure =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: {
            status: true,
            processingWorkerId: true,
            processingLeaseToken: true,
            processingLeaseExpiresAt: true,
          },
        });
      const attemptAfterStaleFailure =
        await client().companyKnowledgeDoclingAttempt.findUniqueOrThrow({
          where: { id: persistedAttempt.id },
          select: { state: true, failedAt: true },
        });
      expect(afterStaleFailure).toMatchObject({
        status: CompanyKnowledgeVersionStatus.PROCESSING,
        processingWorkerId: currentOwnership.processingWorkerId,
        processingLeaseToken: currentOwnership.processingLeaseToken,
      });
      expect(
        afterStaleFailure.processingLeaseExpiresAt!.getTime(),
      ).toBeGreaterThan(Date.now());
      expect(attemptAfterStaleFailure).toEqual({
        state: 'SUBMITTED',
        failedAt: null,
      });

      currentPoll.resolve('SUCCEEDED');
      await currentRun;
      stalePoll.resolve('FAILED');
      await staleRun;
    } finally {
      stalePoll.resolve('FAILED');
      currentPoll.resolve('SUCCEEDED');
      await Promise.allSettled(running);
      await Promise.all(workers.map((worker) => worker.onModuleDestroy()));
      await cleanupFixture(fixture);
    }
  });

  it('resumes a persisted Docling task after lease expiry and commits only the current result', async () => {
    const fixture = await createFixture();
    const firstPoll = deferred<'PENDING' | 'SUCCEEDED' | 'FAILED'>();
    const firstPollStarted = deferred<void>();
    const secondPollResult = deferred<'PENDING' | 'SUCCEEDED' | 'FAILED'>();
    const secondPollStarted = deferred<void>();
    const workers: CompanyKnowledgeProcessingWorker[] = [];
    const running: Promise<void>[] = [];
    try {
      const version = await createVersion(fixture, fixture.userIds[0], {
        contentType: 'application/pdf',
      });
      const firstPort: CompanyKnowledgeDoclingTaskPort = {
        submit: jest.fn().mockResolvedValue('durable-task-id'),
        poll: jest.fn(() => {
          firstPollStarted.resolve(undefined);
          return firstPoll.promise;
        }),
        getResult: jest.fn().mockResolvedValue(doclingResult('# stale output')),
      };
      const firstWorker = makeWorker(jest.fn(), firstPort);
      workers.push(firstWorker);
      const firstRun = runWorker(firstWorker);
      running.push(firstRun);
      await waitForStart(firstPollStarted.promise, 'the first Docling poll');

      const persisted =
        await client().companyKnowledgeDoclingAttempt.findFirstOrThrow({
          where: { versionId: version.id },
        });
      expect(persisted).toMatchObject({
        state: 'SUBMITTED',
        doclingTaskId: 'durable-task-id',
      });

      await client().companyKnowledgeDocumentVersion.update({
        where: { id: version.id },
        data: {
          processingLeaseExpiresAt: new Date(Date.now() - 60_000),
        },
      });
      const secondSubmit = jest.fn();
      const secondPoll = jest.fn(() => {
        secondPollStarted.resolve(undefined);
        return secondPollResult.promise;
      });
      const secondGetResult = jest
        .fn()
        .mockResolvedValue(doclingResult('# current output'));
      const secondPort: CompanyKnowledgeDoclingTaskPort = {
        submit: secondSubmit,
        poll: secondPoll,
        getResult: secondGetResult,
      };
      const secondWorker = makeWorker(jest.fn(), secondPort);
      workers.push(secondWorker);
      const secondRun = runWorker(secondWorker);
      running.push(secondRun);
      await waitForStart(
        secondPollStarted.promise,
        'the recovered Docling poll',
      );

      expect(secondSubmit).not.toHaveBeenCalled();
      expect(secondPoll).toHaveBeenCalledWith('durable-task-id');
      firstPoll.resolve('SUCCEEDED');
      await firstRun;

      const stillOwned =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: {
            status: true,
            processingLeaseToken: true,
          },
        });
      expect(stillOwned.status).toBe(CompanyKnowledgeVersionStatus.PROCESSING);
      expect(stillOwned.processingLeaseToken).not.toBeNull();
      expect(
        await client().companyKnowledgeExtractionRevision.count({
          where: { versionId: version.id },
        }),
      ).toBe(0);
      expect(
        await client().companyKnowledgeRevisionSourceSpan.count({
          where: { revision: { versionId: version.id } },
        }),
      ).toBe(0);
      expect(
        await client().companyKnowledgeDoclingAttempt.findUniqueOrThrow({
          where: { id: persisted.id },
          select: { state: true, completedAt: true },
        }),
      ).toEqual({ state: 'SUBMITTED', completedAt: null });

      secondPollResult.resolve('SUCCEEDED');
      await secondRun;
      const completed =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: version.id },
          select: { status: true },
        });
      const attempt =
        await client().companyKnowledgeDoclingAttempt.findUniqueOrThrow({
          where: { id: persisted.id },
        });
      const extracted = await latestRevisionText(version.id);
      expect(completed.status).toBe(
        CompanyKnowledgeVersionStatus.READY_FOR_REVIEW,
      );
      expect(attempt.state).toBe('COMPLETED');
      expect(extracted).toBe('# current output');
      expect(
        await client().companyKnowledgeExtractionRevision.count({
          where: { versionId: version.id },
        }),
      ).toBe(1);
    } finally {
      firstPoll.resolve('SUCCEEDED');
      secondPollResult.resolve('SUCCEEDED');
      await Promise.allSettled(running);
      await Promise.all(workers.map((worker) => worker.onModuleDestroy()));
      await cleanupFixture(fixture);
    }
  });

  it('preserves ambiguous submissions and retries only after a known terminal failure', async () => {
    const fixture = await createFixture();
    const workers: CompanyKnowledgeProcessingWorker[] = [];
    const running: Promise<void>[] = [];
    try {
      const ambiguous = await createVersion(fixture, fixture.userIds[0], {
        contentType: 'application/pdf',
      });
      const ambiguousSubmit = jest
        .fn()
        .mockRejectedValue(new Error('submission response lost'));
      const ambiguousWorker = makeWorker(jest.fn(), {
        submit: ambiguousSubmit,
        poll: jest.fn(),
        getResult: jest.fn(),
      });
      workers.push(ambiguousWorker);
      const ambiguousRun = runWorker(ambiguousWorker);
      running.push(ambiguousRun);
      await ambiguousRun;

      const unknown =
        await client().companyKnowledgeDoclingAttempt.findFirstOrThrow({
          where: { versionId: ambiguous.id },
        });
      expect(unknown.state).toBe('SUBMISSION_UNKNOWN');
      expect(unknown.doclingTaskId).toBeNull();

      const service = new CompanyKnowledgeService(
        client() as unknown as PrismaService,
        {} as CompanyKnowledgeStorage,
        { emitStatus: jest.fn().mockResolvedValue(undefined) } as never,
        { enabled: true } as never,
      );
      await expect(service.retry(ambiguous.id)).rejects.toThrow(
        'Resolve the unknown Docling submission before retrying',
      );
      expect(
        await client().companyKnowledgeDoclingAttempt.count({
          where: { versionId: ambiguous.id },
        }),
      ).toBe(1);
      expect(
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: ambiguous.id },
          select: { status: true },
        }),
      ).toEqual({ status: CompanyKnowledgeVersionStatus.FAILED });

      await client().companyKnowledgeDoclingAttempt.update({
        where: { id: unknown.id },
        data: {
          state: 'ABANDONED',
          resolvedAt: new Date(),
          resolvedById: fixture.userIds[0],
          resolutionReason: 'Test reconciliation confirmed no active task.',
        },
      });
      await expect(service.retry(ambiguous.id)).resolves.toEqual({
        versionId: ambiguous.id,
        status: 'UPLOADED',
      });
      const resumedAfterResolutionPort: CompanyKnowledgeDoclingTaskPort = {
        submit: jest.fn().mockResolvedValue('after-resolution-task'),
        poll: jest.fn().mockResolvedValue('SUCCEEDED'),
        getResult: jest
          .fn()
          .mockResolvedValue(doclingResult('# explicit retry output')),
      };
      const resumedAfterResolutionWorker = makeWorker(
        jest.fn(),
        resumedAfterResolutionPort,
      );
      workers.push(resumedAfterResolutionWorker);
      const resumedAfterResolutionRun = runWorker(resumedAfterResolutionWorker);
      running.push(resumedAfterResolutionRun);
      await resumedAfterResolutionRun;
      const resolvedAttempts =
        await client().companyKnowledgeDoclingAttempt.findMany({
          where: { versionId: ambiguous.id },
          orderBy: { attemptNumber: 'asc' },
        });
      expect(
        resolvedAttempts.map(({ attemptNumber, state }) => [
          attemptNumber,
          state,
        ]),
      ).toEqual([
        [1, 'ABANDONED'],
        [2, 'COMPLETED'],
      ]);

      const knownFailure = await createVersion(fixture, fixture.userIds[0], {
        contentType: 'application/pdf',
      });
      const failurePort: CompanyKnowledgeDoclingTaskPort = {
        submit: jest.fn().mockResolvedValue('terminal-task'),
        poll: jest.fn().mockResolvedValue('FAILED'),
        getResult: jest.fn(),
      };
      const failureWorker = makeWorker(jest.fn(), failurePort);
      workers.push(failureWorker);
      const failureRun = runWorker(failureWorker);
      running.push(failureRun);
      await failureRun;

      const failedAttempt =
        await client().companyKnowledgeDoclingAttempt.findFirstOrThrow({
          where: { versionId: knownFailure.id },
        });
      expect(failedAttempt.state).toBe('FAILED');
      await expect(service.retry(knownFailure.id)).resolves.toEqual({
        versionId: knownFailure.id,
        status: 'UPLOADED',
      });
      const requeued =
        await client().companyKnowledgeDocumentVersion.findUniqueOrThrow({
          where: { id: knownFailure.id },
          select: { status: true },
        });
      expect(requeued.status).toBe(CompanyKnowledgeVersionStatus.UPLOADED);
      expect(
        await client().companyKnowledgeDoclingAttempt.count({
          where: { versionId: knownFailure.id },
        }),
      ).toBe(1);
      const retrySubmit = jest.fn().mockResolvedValue('retry-task');
      const retryPort: CompanyKnowledgeDoclingTaskPort = {
        submit: retrySubmit,
        poll: jest.fn().mockResolvedValue('SUCCEEDED'),
        getResult: jest
          .fn()
          .mockResolvedValue(doclingResult('# retried output')),
      };
      const retryWorker = makeWorker(jest.fn(), retryPort);
      workers.push(retryWorker);
      const retryRun = runWorker(retryWorker);
      running.push(retryRun);
      await retryRun;
      expect(retrySubmit).toHaveBeenCalledTimes(1);
      const attempts = await client().companyKnowledgeDoclingAttempt.findMany({
        where: { versionId: knownFailure.id },
        orderBy: { attemptNumber: 'asc' },
      });
      expect(
        attempts.map(({ attemptNumber, state }) => [attemptNumber, state]),
      ).toEqual([
        [1, 'FAILED'],
        [2, 'COMPLETED'],
      ]);
    } finally {
      await Promise.allSettled(running);
      await Promise.all(workers.map((worker) => worker.onModuleDestroy()));
      await cleanupFixture(fixture);
    }
  });
});
