import { CompanyKnowledgeProcessingWorker } from './company-knowledge-processing.worker';
import { PrismaService } from '../prisma/prisma.service';
import { CompanyKnowledgeTextExtractionService } from './company-knowledge-text-extraction.service';
import type { CompanyKnowledgeStatusPayload } from './company-knowledge-status.gateway';

const claimed = {
  id: 12,
  documentId: 7,
  storageKey: '9a8b7c6d-5e4f-3210-9876-123456789abc',
  contentType: 'text/plain',
  processingStartedAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

function sqlOf(mock: jest.Mock, callIndex = 0) {
  const calls = mock.mock.calls as unknown[][];
  const template = calls[callIndex]?.[0];
  if (
    !Array.isArray(template) ||
    !template.every((part) => typeof part === 'string')
  )
    throw new Error('Expected a tagged SQL template');
  return template.join(' ');
}

function argumentOf(mock: jest.Mock, callIndex: number, argumentIndex: number) {
  const calls = mock.mock.calls as unknown[][];
  const call = calls[callIndex];
  if (!call) throw new Error('Expected a recorded mock call');
  return call[argumentIndex];
}

function sqlFromCall(call: unknown[]) {
  const template = call[0];
  if (
    !Array.isArray(template) ||
    !template.every((part) => typeof part === 'string')
  )
    throw new Error('Expected a tagged SQL template');
  return template.join(' ');
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeWorker(
  extraction = jest.fn().mockResolvedValue('complete extracted text'),
  overrides: {
    claim?: jest.Mock;
    renew?: jest.Mock;
    complete?: jest.Mock;
    fail?: jest.Mock;
    transaction?: jest.Mock;
  } = {},
) {
  const claim =
    overrides.claim ??
    jest.fn().mockResolvedValue([{ ...claimed, previousStatus: 'UPLOADED' }]);
  const renew = overrides.renew ?? jest.fn().mockResolvedValue(1);
  const complete =
    overrides.complete ??
    jest.fn().mockResolvedValue([
      {
        id: 12,
        documentId: claimed.documentId,
        processingStartedAt: claimed.processingStartedAt,
        updatedAt: new Date('2026-01-01T00:05:00.000Z'),
      },
    ]);
  const fail =
    overrides.fail ??
    jest.fn().mockResolvedValue([
      {
        id: 12,
        documentId: claimed.documentId,
        processingStartedAt: claimed.processingStartedAt,
        updatedAt: new Date('2026-01-01T00:05:00.000Z'),
      },
    ]);
  const createText = jest.fn().mockResolvedValue({ versionId: 12 });
  const queryRaw = jest.fn(
    (template: TemplateStringsArray, ...values: unknown[]) => {
      const sql = template.join(' ');
      if (sql.includes('WITH candidate'))
        return Promise.resolve(claim(template, ...values) as unknown);
      if (sql.includes("'READY_FOR_REVIEW'"))
        return Promise.resolve(complete(template, ...values) as unknown);
      if (sql.includes("'FAILED'"))
        return Promise.resolve(fail(template, ...values) as unknown);
      return Promise.resolve([]);
    },
  );
  const tx = {
    $queryRaw: queryRaw,
    companyKnowledgeExtractedText: { create: createText },
    companyKnowledgeDoclingAttempt: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      findUnique: jest.fn(),
    },
  };
  const transaction =
    overrides.transaction ??
    jest.fn((callback: (db: typeof tx) => Promise<unknown>) => callback(tx));
  const prisma = {
    $queryRaw: queryRaw,
    $executeRaw: renew,
    $transaction: transaction,
  } as unknown as PrismaService;
  const extractor = {
    extract: extraction,
  } as unknown as CompanyKnowledgeTextExtractionService;
  const emittedStatuses: CompanyKnowledgeStatusPayload[] = [];
  const statusGateway = {
    emitStatus: jest.fn((event: CompanyKnowledgeStatusPayload) => {
      emittedStatuses.push(event);
      return Promise.resolve();
    }),
    emittedStatuses,
  };
  return {
    worker: new CompanyKnowledgeProcessingWorker(
      prisma,
      extractor,
      statusGateway as never,
    ),
    claim,
    renew,
    complete,
    fail,
    createText,
    transaction,
    extraction,
    statusGateway,
  };
}

function makeDoclingWorker(
  options: {
    previousStatus?: 'UPLOADED' | 'PROCESSING';
    attempt?: {
      id: number;
      attemptNumber: number;
      state: string;
      doclingTaskId: string | null;
    } | null;
    submit?: jest.Mock;
    poll?: jest.Mock;
    getMarkdown?: jest.Mock;
    renew?: () => number;
    owned?: boolean;
    fail?: boolean;
    createText?: jest.Mock;
  } = {},
) {
  const taskId = 'docling-task-42';
  const queryRaw = jest.fn((template: TemplateStringsArray) => {
    const sql = template.join(' ');
    if (sql.includes('WITH candidate'))
      return Promise.resolve([
        {
          ...claimed,
          contentType: 'application/pdf',
          previousStatus: options.previousStatus ?? 'UPLOADED',
        },
      ]);
    if (sql.includes('SELECT "id"'))
      return Promise.resolve(
        options.owned === false ? [] : [{ id: claimed.id }],
      );
    if (sql.includes("'READY_FOR_REVIEW'"))
      return Promise.resolve(
        options.fail
          ? []
          : [
              {
                id: claimed.id,
                documentId: claimed.documentId,
                processingStartedAt: claimed.processingStartedAt,
                updatedAt: new Date('2026-01-01T00:05:00.000Z'),
              },
            ],
      );
    if (sql.includes("'FAILED'"))
      return Promise.resolve([
        {
          id: claimed.id,
          documentId: claimed.documentId,
          processingStartedAt: claimed.processingStartedAt,
          updatedAt: new Date('2026-01-01T00:05:00.000Z'),
        },
      ]);
    return Promise.resolve([]);
  });
  const executeRaw = jest.fn((template: TemplateStringsArray) => {
    const sql = template.join(' ');
    if (sql.includes('"processingLeaseExpiresAt"'))
      return Promise.resolve(options.renew ? options.renew() : 1);
    if (sql.includes('"CompanyKnowledgeDoclingAttempt"'))
      return Promise.resolve(1);
    return Promise.resolve(0);
  });
  const createdAttempt = {
    id: 44,
    attemptNumber: (options.attempt?.attemptNumber ?? 0) + 1,
    state: 'SUBMITTING',
    doclingTaskId: null,
  };
  const createAttempt = jest.fn().mockResolvedValue(createdAttempt);
  const findFirst = jest.fn().mockResolvedValue(options.attempt ?? null);
  const createText =
    options.createText ??
    jest.fn().mockResolvedValue({ versionId: claimed.id });
  const committedTransactions: string[] = [];
  const tx = {
    $queryRaw: queryRaw,
    $executeRaw: executeRaw,
    companyKnowledgeExtractedText: { create: createText },
    companyKnowledgeDoclingAttempt: {
      findFirst,
      create: createAttempt,
      findUnique: jest.fn().mockResolvedValue({
        state: 'SUBMITTED',
        doclingTaskId: taskId,
      }),
    },
  };
  const transaction = jest.fn(
    async (callback: (db: typeof tx) => Promise<unknown>) => {
      const result = await callback(tx);
      committedTransactions.push('committed');
      return result;
    },
  );
  const prisma = {
    $executeRaw: executeRaw,
    $transaction: transaction,
    companyKnowledgeDoclingAttempt: {
      findUnique: tx.companyKnowledgeDoclingAttempt.findUnique,
    },
  } as unknown as PrismaService;
  const extraction = {
    extract: jest.fn().mockResolvedValue('legacy extracted text'),
  } as unknown as CompanyKnowledgeTextExtractionService;
  const statusGateway = { emitStatus: jest.fn().mockResolvedValue(undefined) };
  const doclingTasks = {
    submit: options.submit ?? jest.fn().mockResolvedValue(taskId),
    poll: options.poll ?? jest.fn().mockResolvedValue('SUCCEEDED'),
    getResult: jest.fn(),
    getMarkdown:
      options.getMarkdown ??
      jest.fn().mockResolvedValue('# extracted Markdown'),
  };
  const worker = new CompanyKnowledgeProcessingWorker(
    prisma,
    extraction,
    statusGateway as never,
    doclingTasks,
  );
  return {
    worker,
    queryRaw,
    executeRaw,
    transaction,
    createAttempt,
    createText,
    committedTransactions,
    statusGateway,
    doclingTasks,
    taskId,
  };
}

describe('CompanyKnowledgeProcessingWorker', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('claims in FIFO order with a single atomic SKIP LOCKED query', async () => {
    const { worker, claim } = makeWorker();

    await worker.trigger();

    const sql = sqlOf(claim);
    expect(sql).toContain('ORDER BY "createdAt" ASC, "id" ASC');
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql).toContain('"processingLeaseExpiresAt" <= CURRENT_TIMESTAMP');
    expect(sql).toContain(
      '"processingStartedAt" = COALESCE("processingStartedAt", CURRENT_TIMESTAMP)',
    );
  });

  it('processes no more than one job at a time per worker instance', async () => {
    const extraction = deferred<string>();
    const {
      worker,
      claim,
      extraction: extract,
    } = makeWorker(jest.fn(() => extraction.promise));

    const first = worker.trigger();
    const concurrent = worker.trigger();
    await new Promise((resolve) => setImmediate(resolve));
    expect(concurrent).toBe(first);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(extract).toHaveBeenCalledTimes(1);

    extraction.resolve('complete extracted text');
    await first;
  });

  it('allows different workers to claim different documents concurrently', async () => {
    const claims = [[{ ...claimed, id: 12 }], [{ ...claimed, id: 13 }]];
    const sharedClaim = jest
      .fn()
      .mockImplementation(() => Promise.resolve(claims.shift() ?? []));
    const sharedRenew = jest.fn().mockResolvedValue(1);
    const queryRaw = jest.fn(
      (template: TemplateStringsArray, ...values: unknown[]) => {
        const sql = template.join(' ');
        if (sql.includes('WITH candidate'))
          return Promise.resolve(sharedClaim(template, ...values) as unknown);
        if (sql.includes("'READY_FOR_REVIEW'"))
          return Promise.resolve([
            {
              id: 12,
              documentId: claimed.documentId,
              processingStartedAt: claimed.processingStartedAt,
              updatedAt: new Date(),
            },
          ]);
        return Promise.resolve([]);
      },
    );
    const transaction = jest.fn(
      (
        callback: (db: {
          $queryRaw: jest.Mock;
          companyKnowledgeExtractedText: { create: jest.Mock };
          companyKnowledgeDoclingAttempt: Record<string, jest.Mock>;
        }) => Promise<unknown>,
      ) =>
        callback({
          $queryRaw: queryRaw,
          companyKnowledgeExtractedText: {
            create: jest.fn().mockResolvedValue(undefined),
          },
          companyKnowledgeDoclingAttempt: {
            findFirst: jest.fn(),
            create: jest.fn(),
            findUnique: jest.fn(),
          },
        }),
    );
    const prisma = {
      $executeRaw: sharedRenew,
      $transaction: transaction,
    } as unknown as PrismaService;
    const extract = jest.fn().mockResolvedValue('text');
    const extraction = {
      extract,
    } as unknown as CompanyKnowledgeTextExtractionService;
    const statusGateway = {
      emitStatus: jest.fn().mockResolvedValue(undefined),
    };
    const first = new CompanyKnowledgeProcessingWorker(
      prisma,
      extraction,
      statusGateway as never,
    );
    const second = new CompanyKnowledgeProcessingWorker(
      prisma,
      extraction,
      statusGateway as never,
    );

    await Promise.all([first.trigger(), second.trigger()]);

    expect(sharedClaim).toHaveBeenCalledTimes(2);
    expect(argumentOf(sharedClaim, 0, 3)).not.toEqual(
      argumentOf(sharedClaim, 1, 3),
    );
    expect(extract).toHaveBeenCalledTimes(2);
  });

  it('renews a live lease and atomically persists complete text with READY_FOR_REVIEW', async () => {
    jest.useFakeTimers();
    const extraction = deferred<string>();
    const { worker, renew, complete, createText, statusGateway } = makeWorker(
      jest.fn(() => extraction.promise),
    );

    const running = worker.trigger();
    await jest.advanceTimersByTimeAsync(20_000);
    expect(renew).toHaveBeenCalledTimes(1);

    extraction.resolve('complete extracted text');
    await running;

    expect(sqlOf(complete)).toContain("'READY_FOR_REVIEW'");
    expect(createText).toHaveBeenCalledWith({
      data: { versionId: claimed.id, text: 'complete extracted text' },
    });
    expect(createText.mock.invocationCallOrder[0]).toBeGreaterThan(
      complete.mock.invocationCallOrder[0],
    );
    expect(sqlOf(complete)).not.toContain('"processingStartedAt" =');
    expect(statusGateway.emittedStatuses.map((event) => event.status)).toEqual([
      'PROCESSING',
      'READY_FOR_REVIEW',
    ]);
    expect(Object.keys(statusGateway.emittedStatuses[0])).toEqual([
      'documentId',
      'versionId',
      'status',
      'stage',
      'processingStartedAt',
      'updatedAt',
    ]);
    expect(
      statusGateway.emitStatus.mock.invocationCallOrder[1],
    ).toBeGreaterThan(createText.mock.invocationCallOrder[0]);
  });

  it('does not emit completion when its lease-guarded update affects no row', async () => {
    const { worker, statusGateway, createText } = makeWorker(
      jest.fn().mockResolvedValue('complete extracted text'),
      { complete: jest.fn().mockResolvedValue([]) },
    );

    await worker.trigger();

    expect(createText).not.toHaveBeenCalled();
    expect(statusGateway.emittedStatuses.map((event) => event.status)).toEqual([
      'PROCESSING',
    ]);
  });

  it('does not complete after losing its lease to a newer claim', async () => {
    jest.useFakeTimers();
    const extraction = deferred<string>();
    const { worker, renew, transaction, statusGateway } = makeWorker(
      jest.fn(() => extraction.promise),
      { renew: jest.fn().mockResolvedValue(0) },
    );

    const running = worker.trigger();
    await jest.advanceTimersByTimeAsync(20_000);
    expect(renew).toHaveBeenCalledTimes(1);
    extraction.resolve('stale extracted text');
    await running;

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(statusGateway.emitStatus).toHaveBeenCalledTimes(1);
    expect(statusGateway.emittedStatuses[0].status).toBe('PROCESSING');
  });

  it('fails a replacement without creating text or changing other versions', async () => {
    const extraction = jest
      .fn()
      .mockRejectedValue(new Error('private parser details'));
    const { worker, fail, statusGateway } = makeWorker(extraction);

    await worker.trigger();

    expect(sqlOf(fail)).toContain('"status" = \'FAILED\'');
    expect(argumentOf(fail, 0, 1)).toBe(
      'Text extraction failed. Verify the file is valid and retry.',
    );
    expect(sqlOf(fail)).not.toContain('"processingStartedAt" =');
    expect(statusGateway.emittedStatuses.map((event) => event.status)).toEqual([
      'PROCESSING',
      'FAILED',
    ]);
  });

  it('creates a PDF attempt transactionally before submitting and atomically completes it', async () => {
    const {
      worker,
      createAttempt,
      createText,
      queryRaw,
      executeRaw,
      doclingTasks,
      statusGateway,
    } = makeDoclingWorker();

    await worker.trigger();

    expect(createAttempt).toHaveBeenCalledWith({
      data: {
        versionId: claimed.id,
        attemptNumber: 1,
        state: 'SUBMITTING',
      },
      select: { id: true, state: true, doclingTaskId: true },
    });
    expect(createAttempt.mock.invocationCallOrder[0]).toBeLessThan(
      doclingTasks.submit.mock.invocationCallOrder[0],
    );
    expect(doclingTasks.poll).toHaveBeenCalledWith('docling-task-42');
    expect(doclingTasks.getMarkdown).toHaveBeenCalledWith('docling-task-42');
    expect(createText).toHaveBeenCalledWith({
      data: { versionId: claimed.id, text: '# extracted Markdown' },
    });
    expect(sqlOf(queryRaw, 1)).toContain('FOR UPDATE');
    expect(sqlOf(queryRaw, 2)).toContain("'READY_FOR_REVIEW'");
    expect(sqlOf(executeRaw, 0)).toContain("'SUBMITTED'");
    expect(sqlOf(executeRaw, 2)).toContain("'COMPLETED'");
    expect(createText.mock.invocationCallOrder[0]).toBeLessThan(
      executeRaw.mock.invocationCallOrder[2],
    );
    expect(statusGateway.emitStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'READY_FOR_REVIEW' }),
    );
  });

  it('marks a reclaimed submitting attempt unknown without resubmitting it', async () => {
    const { worker, doclingTasks, executeRaw, queryRaw, statusGateway } =
      makeDoclingWorker({
        previousStatus: 'PROCESSING',
        attempt: {
          id: 44,
          attemptNumber: 1,
          state: 'SUBMITTING',
          doclingTaskId: null,
        },
      });

    await worker.trigger();

    expect(doclingTasks.submit).not.toHaveBeenCalled();
    expect(sqlOf(queryRaw, 1)).toContain("'FAILED'");
    expect(sqlOf(executeRaw, 0)).toContain("'SUBMISSION_UNKNOWN'");
    expect(statusGateway.emitStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'FAILED' }),
    );
  });

  it('reclaims a submitted task by polling its ID without another submission', async () => {
    const { worker, doclingTasks, createAttempt, createText } =
      makeDoclingWorker({
        previousStatus: 'PROCESSING',
        attempt: {
          id: 44,
          attemptNumber: 1,
          state: 'SUBMITTED',
          doclingTaskId: 'existing-task',
        },
      });

    await worker.trigger();

    expect(createAttempt).not.toHaveBeenCalled();
    expect(doclingTasks.submit).not.toHaveBeenCalled();
    expect(doclingTasks.poll).toHaveBeenCalledWith('existing-task');
    expect(doclingTasks.getMarkdown).toHaveBeenCalledWith('existing-task');
    expect(createText).toHaveBeenCalled();
  });

  it('attaches a late task ID after lease loss but never polls or completes it', async () => {
    jest.useFakeTimers();
    const submitted = deferred<string>();
    const submit = jest.fn(() => submitted.promise);
    const { worker, doclingTasks, executeRaw, queryRaw, statusGateway } =
      makeDoclingWorker({
        submit,
        renew: () => 0,
      });

    const running = worker.trigger();
    await jest.advanceTimersByTimeAsync(20_000);
    submitted.resolve('late-task');
    await running;

    expect(sqlOf(executeRaw, 1)).toContain("'SUBMITTED'");
    expect(doclingTasks.poll).not.toHaveBeenCalled();
    expect(
      queryRaw.mock.calls.some((call) =>
        sqlFromCall(call).includes("'READY_FOR_REVIEW'"),
      ),
    ).toBe(false);
    expect(statusGateway.emitStatus).toHaveBeenCalledTimes(1);
  });

  it('does not fail a submitted attempt after losing its version lease', async () => {
    jest.useFakeTimers();
    const polled = deferred<'PENDING' | 'SUCCEEDED' | 'FAILED'>();
    const pollStarted = deferred<void>();
    let renewals = 0;
    const poll = jest.fn(() => {
      pollStarted.resolve(undefined);
      return polled.promise;
    });
    const { worker, executeRaw, queryRaw, statusGateway } = makeDoclingWorker({
      previousStatus: 'PROCESSING',
      attempt: {
        id: 44,
        attemptNumber: 1,
        state: 'SUBMITTED',
        doclingTaskId: 'existing-task',
      },
      poll,
      renew: () => (renewals++ === 0 ? 1 : 0),
    });

    const running = worker.trigger();
    await pollStarted.promise;
    await jest.advanceTimersByTimeAsync(20_000);
    polled.resolve('FAILED');
    await running;

    expect(
      queryRaw.mock.calls.some((call) =>
        sqlFromCall(call).includes("'FAILED'"),
      ),
    ).toBe(false);
    expect(
      executeRaw.mock.calls.some((call) =>
        sqlFromCall(call).includes("'FAILED'"),
      ),
    ).toBe(false);
    expect(statusGateway.emitStatus).toHaveBeenCalledTimes(1);
  });

  it('renews the lease while a Docling poll is pending', async () => {
    jest.useFakeTimers();
    const pending = deferred<'PENDING' | 'SUCCEEDED' | 'FAILED'>();
    const pollStarted = deferred<void>();
    const poll = jest.fn(() => {
      pollStarted.resolve(undefined);
      return pending.promise;
    });
    const { worker, executeRaw } = makeDoclingWorker({ poll });

    const running = worker.trigger();
    await pollStarted.promise;
    await jest.advanceTimersByTimeAsync(20_000);
    expect(
      executeRaw.mock.calls.some((call) =>
        sqlFromCall(call).includes('"processingLeaseExpiresAt"'),
      ),
    ).toBe(true);

    pending.resolve('SUCCEEDED');
    await running;
  });

  it('does not complete empty Markdown and atomically fails the attempt', async () => {
    const { worker, createText, queryRaw, executeRaw, statusGateway } =
      makeDoclingWorker({
        getMarkdown: jest.fn().mockResolvedValue(' \n\t '),
      });

    await worker.trigger();

    expect(createText).not.toHaveBeenCalled();
    expect(sqlOf(queryRaw, 1)).not.toContain("'READY_FOR_REVIEW'");
    expect(sqlOf(queryRaw, 1)).toContain("'FAILED'");
    expect(sqlOf(executeRaw, 2)).toContain("'FAILED'");
    expect(statusGateway.emitStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'FAILED' }),
    );
  });

  it('rolls back completion writes when extracted-text persistence fails', async () => {
    const transactionError = new Error('text persistence failed');
    const createText = jest.fn().mockRejectedValue(transactionError);
    const { worker, executeRaw, queryRaw, statusGateway } = makeDoclingWorker({
      createText,
    });

    await worker.trigger();

    expect(
      queryRaw.mock.calls.some((call) =>
        sqlFromCall(call).includes("'READY_FOR_REVIEW'"),
      ),
    ).toBe(false);
    expect(
      executeRaw.mock.calls.some((call) =>
        sqlFromCall(call).includes("'COMPLETED'"),
      ),
    ).toBe(false);
    expect(statusGateway.emitStatus).toHaveBeenCalledTimes(1);
  });
});
