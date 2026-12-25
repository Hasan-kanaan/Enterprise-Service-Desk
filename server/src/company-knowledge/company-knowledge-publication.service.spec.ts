import { BadRequestException, ConflictException } from '@nestjs/common';
import { UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CompanyKnowledgeService } from './company-knowledge.service';
import { CompanyKnowledgeStorage } from './company-knowledge.storage';

const actor = { id: 5, role: UserRole.SUPER_ADMIN, sessionVersion: 0 };

const publishedText = [
  '<!-- page:1 -->',
  '# VPN Policy',
  'Applies to all staff.',
  '<!-- figure:fig-1 page=1 -->\n**Figure 1** (page 1)\n\nDescription: Topology.\n<!-- /figure -->',
].join('\n\n');

function makeService(
  options: {
    status?: string;
    latestId?: number;
    figuresReviewed?: boolean;
    text?: string;
    previousPublished?: Array<{
      id: number;
      approvedExtractionRevisionId: number;
    }>;
    existingRun?: boolean;
    aiSearchSetUp?: boolean;
    duplicate?: {
      documentId: number;
      versionNumber: number;
      document: { title: string };
    } | null;
  } = {},
) {
  const queryRaw = jest.fn((template: TemplateStringsArray) => {
    const sql = template.join(' ');
    if (sql.includes('"User"')) return Promise.resolve([{ id: actor.id }]);
    return Promise.resolve([
      {
        status: options.status ?? 'READY_FOR_REVIEW',
        documentId: 3,
        versionNumber: 2,
      },
    ]);
  });
  const versionUpdate = jest.fn().mockResolvedValue({});
  const eventCreate = jest.fn().mockResolvedValue({});
  const runCreate = jest.fn().mockResolvedValue({ id: 90 });
  const chunkCreate = jest.fn().mockResolvedValue({ count: 2 });
  const duplicateLookup = jest
    .fn()
    .mockResolvedValue(options.duplicate ?? null);
  const tx = {
    $queryRaw: queryRaw,
    $executeRaw: jest.fn().mockResolvedValue(1),
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: actor.id,
        role: UserRole.SUPER_ADMIN,
        status: 'ACTIVE',
        activatedAt: new Date(),
        sessionVersion: 0,
      }),
    },
    companyKnowledgeExtractionRevision: {
      findFirst: jest.fn().mockResolvedValue({
        id: options.latestId ?? 71,
        text: options.text ?? publishedText,
        figures: [
          {
            figureKey: 'fig-1',
            reviewedAt: options.figuresReviewed === false ? null : new Date(),
          },
        ],
      }),
    },
    companyKnowledgeDocumentVersion: {
      findMany: jest.fn().mockResolvedValue(options.previousPublished ?? []),
      update: versionUpdate,
      findFirst: duplicateLookup,
    },
    companyKnowledgePublicationEvent: { create: eventCreate },
    companyKnowledgeChunkingRun: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          options.existingRun ? { _count: { chunks: 2 } } : null,
        ),
      create: runCreate,
    },
    companyKnowledgeChunk: { createMany: chunkCreate },
    companyKnowledgeDocument: {
      findUnique: jest.fn().mockResolvedValue({ title: 'Handbook' }),
    },
    auditEvent: { create: jest.fn() },
  };
  const emitStatus = jest.fn().mockResolvedValue(undefined);
  const service = new CompanyKnowledgeService(
    {
      $transaction: (callback: (db: typeof tx) => Promise<unknown>) =>
        callback(tx),
      companyKnowledgeDocumentVersion: {
        findFirst: duplicateLookup,
        findUnique: jest.fn((args: { where: { id: number } }) =>
          Promise.resolve({
            id: args.where.id,
            documentId: 3,
            status: 'PUBLISHED',
            processingStartedAt: null,
            updatedAt: new Date(),
          }),
        ),
      },
    } as unknown as PrismaService,
    { put: jest.fn() } as unknown as CompanyKnowledgeStorage,
    { emitStatus } as never,
    { enabled: options.aiSearchSetUp ?? true } as never,
  );
  return {
    service,
    versionUpdate,
    eventCreate,
    runCreate,
    chunkCreate,
    emitStatus,
  };
}

describe('CompanyKnowledgeService publication', () => {
  it('refuses to publish while AI search is not set up and changes nothing', async () => {
    const { service, versionUpdate, eventCreate, runCreate, emitStatus } =
      makeService({ aiSearchSetUp: false });

    await expect(service.publish(12, 71, actor)).rejects.toThrow(
      'AI search is not set up on the server',
    );

    expect(versionUpdate).not.toHaveBeenCalled();
    expect(eventCreate).not.toHaveBeenCalled();
    expect(runCreate).not.toHaveBeenCalled();
    expect(emitStatus).not.toHaveBeenCalled();
  });

  it('publishes the latest revision, chunks it and records the event', async () => {
    const { service, versionUpdate, eventCreate, runCreate, chunkCreate } =
      makeService();

    await expect(service.publish(12, 71, actor)).resolves.toEqual({
      versionId: 12,
      status: 'PUBLISHED',
      approvedRevisionId: 71,
      chunkCount: 2,
      deactivatedVersionIds: [],
    });

    expect(versionUpdate).toHaveBeenCalledWith({
      where: { id: 12 },
      data: {
        status: 'PUBLISHED',
        approvedExtractionRevisionId: 71,
        approvedById: actor.id,
        approvedAt: expect.any(Date) as Date,
        searchIndexStatus: 'PENDING',
        searchIndexError: null,
        searchIndexedAt: null,
        searchIndexAttempts: 0,
        searchIndexNextAttemptAt: null,
      },
    });
    expect(eventCreate).toHaveBeenCalledWith({
      data: {
        versionId: 12,
        revisionId: 71,
        actorId: actor.id,
        action: 'PUBLISH',
      },
    });
    expect(runCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          revisionId: 71,
          algorithm: 'company-knowledge-markdown-sections',
          algorithmVersion: 'v1',
        }) as unknown,
      }),
    );
    const rows = (
      chunkCreate.mock.calls[0] as [{ data: Array<Record<string, unknown>> }]
    )[0].data;
    expect(rows).toMatchObject([
      {
        runId: 90,
        revisionId: 71,
        ordinal: 1,
        sectionPath: ['VPN Policy'],
        text: '# VPN Policy\n\nApplies to all staff.',
        pageStart: 1,
        figureKeys: [],
      },
      {
        ordinal: 2,
        text: '**Figure 1** (page 1)\n\nDescription: Topology.',
        figureKeys: ['fig-1'],
      },
    ]);
  });

  it('deactivates the previously published version of the document', async () => {
    const { service, versionUpdate, eventCreate, emitStatus } = makeService({
      previousPublished: [{ id: 9, approvedExtractionRevisionId: 60 }],
    });

    const result = await service.publish(12, 71, actor);

    expect(result.deactivatedVersionIds).toEqual([9]);
    expect(versionUpdate).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { status: 'DEACTIVATED' },
    });
    expect(eventCreate).toHaveBeenCalledWith({
      data: {
        versionId: 9,
        revisionId: 60,
        actorId: actor.id,
        action: 'DEACTIVATE',
        evidence: 'Replaced by version 2.',
      },
    });
    expect(emitStatus).toHaveBeenCalledTimes(2);
  });

  it('reuses an existing chunking run when a revision is published again', async () => {
    const { service, runCreate, chunkCreate } = makeService({
      existingRun: true,
    });

    await expect(service.publish(12, 71, actor)).resolves.toMatchObject({
      chunkCount: 2,
    });
    expect(runCreate).not.toHaveBeenCalled();
    expect(chunkCreate).not.toHaveBeenCalled();
  });

  it('refuses to publish while figures are unreviewed', async () => {
    const { service, versionUpdate } = makeService({ figuresReviewed: false });

    await expect(service.publish(12, 71, actor)).rejects.toThrow(
      'Review the remaining figure before publishing.',
    );
    expect(versionUpdate).not.toHaveBeenCalled();
  });

  it('refuses to publish a revision that is no longer the latest', async () => {
    const { service } = makeService({ latestId: 80 });

    await expect(service.publish(12, 71, actor)).rejects.toThrow(
      ConflictException,
    );
  });

  it('refuses to publish a document without text', async () => {
    const { service } = makeService({ text: '<!-- page:1 -->\n\n# Title' });

    await expect(service.publish(12, 71, actor)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('refuses to publish a version that is not awaiting review', async () => {
    const { service } = makeService({ status: 'PUBLISHED' });

    await expect(service.publish(12, 71, actor)).rejects.toThrow(
      'Only document versions awaiting review can be published.',
    );
  });

  it('rejects a version with the reviewer reason', async () => {
    const { service, versionUpdate, eventCreate } = makeService();

    await expect(service.reject(12, 'Outdated policy', actor)).resolves.toEqual(
      { versionId: 12, status: 'REJECTED' },
    );
    expect(versionUpdate).toHaveBeenCalledWith({
      where: { id: 12 },
      data: { status: 'REJECTED' },
    });
    expect(eventCreate).toHaveBeenCalledWith({
      data: {
        versionId: 12,
        revisionId: 71,
        actorId: actor.id,
        action: 'REJECT',
        evidence: 'Outdated policy',
      },
    });
  });
});

describe('CompanyKnowledgeService duplicate uploads', () => {
  const upload = {
    path: 'staging/policy.pdf',
    stagingDirectory: 'staging',
    originalName: 'policy (1).pdf',
    contentType: 'application/pdf',
    byteSize: 128,
    sha256: 'a'.repeat(64),
  };

  it('rejects a file whose contents were already uploaded, before storing it', async () => {
    const { service } = makeService({
      duplicate: {
        documentId: 3,
        versionNumber: 1,
        document: { title: 'policy.pdf' },
      },
    });

    await expect(service.uploadNew(upload, { id: 7 })).rejects.toThrow(
      'This file was already uploaded as "policy.pdf" (version 1).',
    );
  });

  it('explains when a new version is identical to an existing one', async () => {
    const { service } = makeService({
      duplicate: {
        documentId: 3,
        versionNumber: 2,
        document: { title: 'policy.pdf' },
      },
    });
    (
      service as unknown as {
        prisma: { companyKnowledgeDocument: { findUnique: jest.Mock } };
      }
    ).prisma.companyKnowledgeDocument = {
      findUnique: jest.fn().mockResolvedValue({ id: 3 }),
    };

    await expect(service.uploadVersion(3, upload, { id: 7 })).rejects.toThrow(
      'This file is identical to version 2 of this document.',
    );
  });

  it('looks duplicates up by content hash, ignoring rejected copies', async () => {
    const lookup = jest.fn().mockResolvedValue(null);
    const service = new CompanyKnowledgeService(
      {
        companyKnowledgeDocumentVersion: { findFirst: lookup },
        $transaction: jest.fn().mockRejectedValue(new Error('stop here')),
      } as unknown as PrismaService,
      {
        put: jest.fn().mockResolvedValue(undefined),
        remove: jest.fn().mockResolvedValue(undefined),
      } as unknown as CompanyKnowledgeStorage,
      { emitStatus: jest.fn() } as never,
      { enabled: true } as never,
    );

    await expect(service.uploadNew(upload, { id: 7 })).rejects.toThrow(
      'stop here',
    );
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { sha256: upload.sha256, status: { not: 'REJECTED' } },
      }),
    );
  });
});
