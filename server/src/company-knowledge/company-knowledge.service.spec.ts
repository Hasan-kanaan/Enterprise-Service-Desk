import { CompanyKnowledgeService } from './company-knowledge.service';
import { CompanyKnowledgeStorage } from './company-knowledge.storage';
import { PrismaService } from '../prisma/prisma.service';

describe('CompanyKnowledgeService persistence reconciliation', () => {
  const upload = {
    path: 'private-staging/original.pdf',
    stagingDirectory: 'private-staging',
    originalName: 'original.pdf',
    contentType: 'application/pdf',
    byteSize: 128,
    sha256: 'digest',
  };

  it('returns the committed record when the transaction reports an error after commit', async () => {
    const persistedDocument = {
      id: 1,
      title: upload.originalName,
      versions: [
        {
          id: 2,
          originalName: upload.originalName,
          status: 'UPLOADED',
          processingStartedAt: null,
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
      ],
    };
    const transaction = {
      auditEvent: { create: jest.fn().mockResolvedValue({}) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      companyKnowledgeDocumentVersion: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      companyKnowledgeDocument: {
        create: jest.fn().mockResolvedValue(persistedDocument),
      },
    };
    const prisma = {
      companyKnowledgeDocumentVersion: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      $transaction: jest.fn(
        async (callback: (db: typeof transaction) => Promise<unknown>) => {
          await callback(transaction);
          throw new Error('commit acknowledgement lost');
        },
      ),
      companyKnowledgeDocument: {
        findFirst: jest.fn().mockResolvedValue(persistedDocument),
      },
    } as unknown as PrismaService;
    const put = jest.fn().mockResolvedValue(undefined);
    const remove = jest.fn().mockResolvedValue(undefined);
    const storage = { put, remove } as unknown as CompanyKnowledgeStorage;
    const statusGateway = {
      emitStatus: jest.fn().mockResolvedValue(undefined),
    };
    const service = new CompanyKnowledgeService(
      prisma,
      storage,
      statusGateway as never,
      { enabled: true } as never,
    );

    await expect(service.uploadNew(upload, { id: 7 })).resolves.toEqual(
      persistedDocument,
    );
    expect(put).toHaveBeenCalledWith(expect.any(String), upload.path);
    expect(remove).not.toHaveBeenCalled();
    expect(statusGateway.emitStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: 1,
        versionId: 2,
        status: 'UPLOADED',
        stage: null,
      }),
    );
  });

  it('broadcasts a new version only after its transaction commits', async () => {
    const version = {
      id: 12,
      versionNumber: 2,
      originalName: upload.originalName,
      contentType: upload.contentType,
      byteSize: upload.byteSize,
      status: 'UPLOADED',
      processingStartedAt: null,
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 3 }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      companyKnowledgeDocumentVersion: {
        findFirst: jest.fn().mockResolvedValue(null),
        aggregate: jest.fn().mockResolvedValue({ _max: { versionNumber: 1 } }),
        create: jest.fn().mockResolvedValue(version),
      },
      companyKnowledgeDocument: {
        update: jest.fn().mockResolvedValue(undefined),
      },
    };
    let committed = false;
    const transaction = jest.fn(
      async (callback: (db: typeof tx) => Promise<unknown>) => {
        const result = await callback(tx);
        committed = true;
        return result;
      },
    );
    const put = jest.fn().mockResolvedValue(undefined);
    const statusGateway = {
      emitStatus: jest.fn(() => {
        expect(committed).toBe(true);
        return Promise.resolve();
      }),
    };
    const service = new CompanyKnowledgeService(
      {
        companyKnowledgeDocument: {
          findUnique: jest.fn().mockResolvedValue({ id: 3 }),
        },
        companyKnowledgeDocumentVersion: {
          findUnique: jest.fn(),
          findFirst: jest.fn().mockResolvedValue(null),
        },
        $transaction: transaction,
      } as unknown as PrismaService,
      { put, remove: jest.fn() } as unknown as CompanyKnowledgeStorage,
      statusGateway as never,
      { enabled: true } as never,
    );

    await expect(service.uploadVersion(3, upload, { id: 7 })).resolves.toEqual(
      version,
    );
    expect(put).toHaveBeenCalledWith(expect.any(String), upload.path);
    expect(statusGateway.emitStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: 3,
        versionId: 12,
        status: 'UPLOADED',
        stage: null,
      }),
    );
  });

  describe('CompanyKnowledgeService extraction access and retry', () => {
    it('atomically resets only a failed version and keeps its revision history', async () => {
      const versionUpdate = jest.fn().mockResolvedValue({ count: 1 });
      const readVersion = jest.fn().mockResolvedValue({
        id: 12,
        documentId: 3,
        status: 'UPLOADED',
        processingStartedAt: null,
        updatedAt: new Date('2026-01-01T00:01:00.000Z'),
      });
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 12 }]),
        companyKnowledgeDocumentVersion: {
          updateMany: versionUpdate,
          findUnique: readVersion,
        },
        companyKnowledgeDoclingAttempt: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      };
      let committed = false;
      const transaction = jest.fn(
        async (callback: (db: typeof tx) => Promise<unknown>) => {
          const result = await callback(tx);
          committed = true;
          return result;
        },
      );
      const statusGateway = {
        emitStatus: jest.fn(() => {
          expect(committed).toBe(true);
          return Promise.resolve();
        }),
      };
      const service = new CompanyKnowledgeService(
        { $transaction: transaction } as unknown as PrismaService,
        {} as CompanyKnowledgeStorage,
        statusGateway as never,
        { enabled: true } as never,
      );

      await expect(service.retry(12)).resolves.toEqual({
        versionId: 12,
        status: 'UPLOADED',
      });
      expect(versionUpdate).toHaveBeenCalledWith({
        where: { id: 12, status: 'FAILED' },
        data: {
          status: 'UPLOADED',
          processingError: null,
          processingStartedAt: null,
        },
      });
      expect(readVersion).toHaveBeenCalled();
      expect(statusGateway.emitStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          documentId: 3,
          versionId: 12,
          status: 'UPLOADED',
        }),
      );
    });

    it('rejects duplicate retries after another retry wins the state transition', async () => {
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        companyKnowledgeDocumentVersion: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        companyKnowledgeDoclingAttempt: {
          findFirst: jest.fn(),
        },
      };
      const statusGateway = { emitStatus: jest.fn() };
      const service = new CompanyKnowledgeService(
        {
          $transaction: (callback: (db: typeof tx) => Promise<unknown>) =>
            callback(tx),
        } as unknown as PrismaService,
        {} as CompanyKnowledgeStorage,
        statusGateway as never,
        { enabled: true } as never,
      );

      await expect(service.retry(12)).rejects.toThrow(
        'Only failed company document versions can be retried',
      );
      expect(statusGateway.emitStatus).not.toHaveBeenCalled();
    });

    it('does not broadcast a retry when its transaction fails', async () => {
      const transactionError = new Error('transaction rolled back');
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 12 }]),
        companyKnowledgeDocumentVersion: {
          updateMany: jest.fn().mockRejectedValue(transactionError),
        },
        companyKnowledgeDoclingAttempt: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      };
      const statusGateway = { emitStatus: jest.fn() };
      const service = new CompanyKnowledgeService(
        {
          $transaction: (callback: (db: typeof tx) => Promise<unknown>) =>
            callback(tx),
        } as unknown as PrismaService,
        {} as CompanyKnowledgeStorage,
        statusGateway as never,
        { enabled: true } as never,
      );

      await expect(service.retry(12)).rejects.toBe(transactionError);
      expect(statusGateway.emitStatus).not.toHaveBeenCalled();
    });

    it('returns the latest revision of the Markdown with its figures', async () => {
      const createdAt = new Date('2026-01-01T00:00:00.000Z');
      const figure = {
        figureKey: 'fig-1',
        ordinal: 1,
        pageNumber: 2,
        caption: null,
        classification: 'flow_chart',
        description: 'A network diagram.',
        reviewedAt: null,
      };
      const revisions = {
        findFirst: jest.fn().mockResolvedValue({
          id: 71,
          revisionNumber: 2,
          parentRevisionId: 70,
          text: 'private text',
          provenanceStatus: 'VERIFIED',
          createdAt,
          createdBy: { id: 5, displayName: 'Admin' },
          version: {
            id: 12,
            documentId: 3,
            versionNumber: 1,
            originalName: 'policy.pdf',
            contentType: 'application/pdf',
            status: 'READY_FOR_REVIEW',
            document: { title: 'Policy' },
            approvedExtractionRevisionId: null,
            approvedAt: null,
            approvedBy: null,
          },
          figures: [figure],
        }),
      };
      const service = new CompanyKnowledgeService(
        {
          companyKnowledgeExtractionRevision: revisions,
        } as unknown as PrismaService,
        {} as CompanyKnowledgeStorage,
        { emitStatus: jest.fn() } as never,
        { enabled: true } as never,
      );

      await expect(service.extractedText(12)).resolves.toEqual({
        revisionId: 71,
        revisionNumber: 2,
        parentRevisionId: 70,
        text: 'private text',
        provenanceStatus: 'VERIFIED',
        createdAt,
        createdBy: { id: 5, displayName: 'Admin' },
        version: {
          id: 12,
          documentId: 3,
          documentTitle: 'Policy',
          versionNumber: 1,
          originalName: 'policy.pdf',
          contentType: 'application/pdf',
          status: 'READY_FOR_REVIEW',
        },
        publication: {
          approvedRevisionId: null,
          approvedAt: null,
          approvedBy: null,
          chunkCount: 0,
          rejection: null,
        },
        aiSearchSetUp: true,
        figures: [figure],
      });
      expect(revisions.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { versionId: 12 },
          orderBy: { revisionNumber: 'desc' },
        }),
      );
    });

    it('reports a version without any revision as not found', async () => {
      const service = new CompanyKnowledgeService(
        {
          companyKnowledgeExtractionRevision: {
            findFirst: jest.fn().mockResolvedValue(null),
          },
        } as unknown as PrismaService,
        {} as CompanyKnowledgeStorage,
        { emitStatus: jest.fn() } as never,
        { enabled: true } as never,
      );

      await expect(service.extractedText(12)).rejects.toThrow(
        'Extracted company document text not found',
      );
    });

    it('rejects unknown submissions without changing the version', async () => {
      const versionUpdate = jest.fn();
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 12 }]),
        companyKnowledgeDocumentVersion: { updateMany: versionUpdate },
        companyKnowledgeDoclingAttempt: {
          findFirst: jest.fn().mockResolvedValue({
            state: 'SUBMISSION_UNKNOWN',
          }),
        },
      };
      const service = new CompanyKnowledgeService(
        {
          $transaction: (callback: (db: typeof tx) => Promise<unknown>) =>
            callback(tx),
        } as unknown as PrismaService,
        {} as CompanyKnowledgeStorage,
        { emitStatus: jest.fn() } as never,
        { enabled: true } as never,
      );

      await expect(service.retry(12)).rejects.toThrow(
        'Resolve the unknown Docling submission before retrying',
      );
      expect(versionUpdate).not.toHaveBeenCalled();
    });

    it('requeues a submitted task without replacing its attempt', async () => {
      const versionUpdate = jest.fn().mockResolvedValue({ count: 1 });
      const readVersion = jest.fn().mockResolvedValue({
        id: 12,
        documentId: 3,
        status: 'UPLOADED',
        processingStartedAt: null,
        updatedAt: new Date('2026-01-01T00:01:00.000Z'),
      });
      const attemptDelete = jest.fn();
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 12 }]),
        companyKnowledgeDocumentVersion: {
          updateMany: versionUpdate,
          findUnique: readVersion,
        },
        companyKnowledgeDoclingAttempt: {
          findFirst: jest.fn().mockResolvedValue({ state: 'SUBMITTED' }),
          deleteMany: attemptDelete,
        },
      };
      const service = new CompanyKnowledgeService(
        {
          $transaction: (callback: (db: typeof tx) => Promise<unknown>) =>
            callback(tx),
        } as unknown as PrismaService,
        {} as CompanyKnowledgeStorage,
        { emitStatus: jest.fn().mockResolvedValue(undefined) } as never,
        { enabled: true } as never,
      );

      await expect(service.retry(12)).resolves.toEqual({
        versionId: 12,
        status: 'UPLOADED',
      });
      expect(attemptDelete).not.toHaveBeenCalled();
    });

    it('allows only SUPER_ADMIN to resolve unknown submissions', async () => {
      const transaction = jest.fn();
      const service = new CompanyKnowledgeService(
        { $transaction: transaction } as unknown as PrismaService,
        {} as CompanyKnowledgeStorage,
        { emitStatus: jest.fn() } as never,
        { enabled: true } as never,
      );

      await expect(
        service.resolveUnknownDoclingAttempt(12, 4, 'verified', {
          id: 7,
          role: 'ADMIN',
        }),
      ).rejects.toThrow('Only the super admin can do this');
      expect(transaction).not.toHaveBeenCalled();
    });

    it('requires a non-empty reason when resolving an unknown submission', async () => {
      const transaction = jest.fn();
      const service = new CompanyKnowledgeService(
        { $transaction: transaction } as unknown as PrismaService,
        {} as CompanyKnowledgeStorage,
        { emitStatus: jest.fn() } as never,
        { enabled: true } as never,
      );

      await expect(
        service.resolveUnknownDoclingAttempt(12, 4, '   ', {
          id: 7,
          role: 'SUPER_ADMIN',
        }),
      ).rejects.toThrow('A resolution reason is required');
      expect(transaction).not.toHaveBeenCalled();
    });

    it('records resolver, timestamp and reason without retrying the version', async () => {
      const attemptUpdate = jest.fn().mockResolvedValue({ count: 1 });
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 7 }]),
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: 7,
            role: 'SUPER_ADMIN',
            status: 'ACTIVE',
            activatedAt: new Date(),
            sessionVersion: 0,
          }),
        },
        companyKnowledgeDoclingAttempt: {
          updateMany: attemptUpdate,
        },
        companyKnowledgeDocumentVersion: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findUnique: jest.fn().mockResolvedValue({
            id: 12,
            documentId: 3,
            status: 'FAILED',
            processingStartedAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-01T00:01:00.000Z'),
          }),
        },
      };
      const statusGateway = {
        emitStatus: jest.fn().mockResolvedValue(undefined),
      };
      const service = new CompanyKnowledgeService(
        {
          $transaction: (callback: (db: typeof tx) => Promise<unknown>) =>
            callback(tx),
        } as unknown as PrismaService,
        {} as CompanyKnowledgeStorage,
        statusGateway as never,
        { enabled: true } as never,
      );

      await expect(
        service.resolveUnknownDoclingAttempt(12, 4, '  task absent  ', {
          id: 7,
          role: 'SUPER_ADMIN',
          sessionVersion: 0,
        }),
      ).resolves.toEqual({
        versionId: 12,
        attemptId: 4,
        state: 'ABANDONED',
      });
      const updateCalls = attemptUpdate.mock.calls as unknown[][];
      const rawUpdateArgs = updateCalls[0]?.[0];
      if (typeof rawUpdateArgs !== 'object' || rawUpdateArgs === null)
        throw new Error('Expected attempt update arguments');
      const updateArgs = rawUpdateArgs as {
        where: Record<string, unknown>;
        data: {
          state: string;
          resolvedAt: Date;
          resolvedById: number;
          resolutionReason: string;
        };
      };
      expect(updateArgs.where).toEqual({
        id: 4,
        versionId: 12,
        state: 'SUBMISSION_UNKNOWN',
        doclingTaskId: null,
        resolvedAt: null,
        resolvedById: null,
      });
      expect(updateArgs.data).toMatchObject({
        state: 'ABANDONED',
        resolvedById: 7,
        resolutionReason: 'task absent',
      });
      expect(updateArgs.data.resolvedAt).toBeInstanceOf(Date);
      expect(statusGateway.emitStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          documentId: 3,
          versionId: 12,
          status: 'FAILED',
        }),
      );
    });
  });

  it('retains the object when a commit outcome cannot be reconciled', async () => {
    const transaction = {
      auditEvent: { create: jest.fn().mockResolvedValue({}) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      companyKnowledgeDocumentVersion: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      companyKnowledgeDocument: {
        create: jest.fn().mockResolvedValue({ id: 1 }),
      },
    };
    const commitError = new Error('commit acknowledgement lost');
    const prisma = {
      companyKnowledgeDocumentVersion: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      $transaction: jest.fn(
        async (callback: (db: typeof transaction) => Promise<unknown>) => {
          await callback(transaction);
          throw commitError;
        },
      ),
      companyKnowledgeDocument: {
        findFirst: jest
          .fn()
          .mockRejectedValue(new Error('database temporarily unavailable')),
      },
    } as unknown as PrismaService;
    const put = jest.fn().mockResolvedValue(undefined);
    const remove = jest.fn().mockResolvedValue(undefined);
    const storage = { put, remove } as unknown as CompanyKnowledgeStorage;
    const statusGateway = {
      emitStatus: jest.fn(),
    };
    const service = new CompanyKnowledgeService(
      prisma,
      storage,
      statusGateway as never,
      { enabled: true } as never,
    );

    await expect(service.uploadNew(upload, { id: 7 })).rejects.toBe(
      commitError,
    );
    expect(remove).not.toHaveBeenCalled();
    expect(statusGateway.emitStatus).not.toHaveBeenCalled();
  });
});
