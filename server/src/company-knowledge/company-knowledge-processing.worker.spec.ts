import { CompanyKnowledgeProcessingWorker } from './company-knowledge-processing.worker';
import { PrismaService } from '../prisma/prisma.service';
import { CompanyKnowledgeTextExtractionService } from './company-knowledge-text-extraction.service';
import type { CompanyKnowledgeStatusPayload } from './company-knowledge-status.gateway';
import { parseCompanyKnowledgeDoclingResult } from './company-knowledge-docling-result.dto';

const claimed = {
  id: 12,
  documentId: 7,
  storageKey: '9a8b7c6d-5e4f-3210-9876-123456789abc',
  contentType: 'text/plain',
  sha256: 'a'.repeat(64),
  processingStartedAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

function provenanceAssertion(charspan: [number, number], page = 1) {
  return {
    page_no: page,
    charspan,
    bbox: {
      l: 10,
      t: 10,
      r: 40,
      b: 20,
      coord_origin: 'TOPLEFT',
    },
  };
}

function textItem(
  index: number,
  text: string,
  options: {
    label?: string;
    contentLayer?: string;
    provenance?: Array<ReturnType<typeof provenanceAssertion>>;
  } = {},
) {
  return {
    self_ref: `#/texts/${index}`,
    parent: { $ref: '#/body' },
    label: options.label ?? 'text',
    text,
    orig: text,
    children: [],
    content_layer: options.contentLayer ?? 'body',
    prov: options.provenance ?? [
      provenanceAssertion([0, Array.from(text).length]),
    ],
  };
}

function rawDoclingDocument(
  bodyChildren: string[],
  options: {
    texts?: unknown[];
    pictures?: unknown[];
    tables?: unknown[];
  } = {},
) {
  return {
    schema_name: 'DoclingDocument',
    version: '1.0.0',
    name: 'worker-test',
    body: {
      self_ref: '#/body',
      children: bodyChildren.map((ref) => ({ $ref: ref })),
    },
    texts: options.texts ?? [],
    pictures: options.pictures ?? [],
    tables: options.tables ?? [],
    pages: { '1': { page_no: 1, size: { width: 100, height: 100 } } },
  };
}

function doclingResult(
  markdown = '# extracted Markdown',
  jsonDocument?: unknown,
) {
  if (jsonDocument !== undefined)
    return parseCompanyKnowledgeDoclingResult({
      md_content: markdown,
      json_content: jsonDocument,
    });

  const isTitle = markdown.startsWith('# ');
  const text = isTitle ? markdown.slice(2) : markdown;
  const codePointLength = Array.from(text).length;
  return parseCompanyKnowledgeDoclingResult({
    md_content: markdown,
    json_content: {
      schema_name: 'DoclingDocument',
      version: '1.0.0',
      name: 'worker-test',
      body: { self_ref: '#/body', children: [{ $ref: '#/texts/0' }] },
      texts: [
        {
          self_ref: '#/texts/0',
          parent: { $ref: '#/body' },
          label: isTitle ? 'title' : 'text',
          text,
          orig: text,
          children: [],
          content_layer: 'body',
          prov:
            codePointLength > 0
              ? [
                  {
                    page_no: 1,
                    charspan: [0, codePointLength],
                    bbox: {
                      l: 10,
                      t: 10,
                      r: 40,
                      b: 20,
                      coord_origin: 'TOPLEFT',
                    },
                  },
                ]
              : [],
        },
      ],
      pages: { '1': { page_no: 1, size: { width: 100, height: 100 } } },
    },
  });
}

const PAGE_ONE = '<!-- page:1 -->\n\n';

function figureResult() {
  return doclingResult(
    '<!-- image -->',
    rawDoclingDocument(['#/pictures/0'], {
      pictures: [
        {
          self_ref: '#/pictures/0',
          parent: { $ref: '#/body' },
          label: 'picture',
          prov: [provenanceAssertion([0, 0])],
          meta: {
            description: { text: 'A network diagram.' },
            classification: { predictions: [{ class_name: 'flow_chart' }] },
          },
        },
      ],
    }),
  );
}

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

function firstMockArgument<T>(mock: jest.Mock): T {
  const calls = mock.mock.calls as unknown[][];
  const call = calls[0];
  if (!call) throw new Error('Expected a recorded mock call');
  return call[0] as T;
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
  const createRevision = jest.fn().mockResolvedValue({ id: 71 });
  const createSourceSpans = jest.fn().mockResolvedValue({ count: 1 });
  const createFigures = jest.fn().mockResolvedValue({ count: 0 });
  const queryRaw = jest.fn(
    (template: TemplateStringsArray, ...values: unknown[]) => {
      const sql = template.join(' ');
      if (sql.includes('WITH candidate'))
        return Promise.resolve(claim(template, ...values) as unknown);
      if (sql.includes('FOR UPDATE')) return Promise.resolve([{ id: 12 }]);
      if (sql.includes("'READY_FOR_REVIEW'"))
        return Promise.resolve(complete(template, ...values) as unknown);
      if (sql.includes("'FAILED'"))
        return Promise.resolve(fail(template, ...values) as unknown);
      return Promise.resolve([]);
    },
  );
  const tx = {
    $queryRaw: queryRaw,
    companyKnowledgeExtractionRevision: {
      aggregate: jest
        .fn()
        .mockResolvedValue({ _max: { revisionNumber: null } }),
      create: createRevision,
    },
    companyKnowledgeRevisionSourceSpan: { createMany: createSourceSpans },
    companyKnowledgeFigure: { createMany: createFigures },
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
    createRevision,
    createSourceSpans,
    createFigures,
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
    getResult?: jest.Mock;
    renew?: () => number;
    owned?: boolean;
    fail?: boolean;
    failAt?: 'revision' | 'source spans' | 'figures' | 'attempt' | 'version';
    existingRevisionNumber?: number | null;
    createRevision?: jest.Mock;
    createSourceSpans?: jest.Mock;
    createFigures?: jest.Mock;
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
        options.fail || options.failAt === 'version'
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
    if (sql.includes("'COMPLETED'"))
      return Promise.resolve(options.failAt === 'attempt' ? 0 : 1);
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
  const createRevision =
    options.createRevision ??
    (options.failAt === 'revision'
      ? jest.fn().mockRejectedValue(new Error('revision failure'))
      : jest.fn().mockResolvedValue({ id: 71 }));
  const createSourceSpans =
    options.createSourceSpans ??
    (options.failAt === 'source spans'
      ? jest.fn().mockRejectedValue(new Error('source span failure'))
      : jest.fn().mockResolvedValue({ count: 1 }));
  const createFigures =
    options.createFigures ??
    (options.failAt === 'figures'
      ? jest.fn().mockRejectedValue(new Error('figure failure'))
      : jest.fn().mockResolvedValue({ count: 1 }));
  const aggregate = jest.fn().mockResolvedValue({
    _max: { revisionNumber: options.existingRevisionNumber ?? null },
  });
  const committedTransactions: string[] = [];
  const tx = {
    $queryRaw: queryRaw,
    $executeRaw: executeRaw,
    companyKnowledgeExtractionRevision: { aggregate, create: createRevision },
    companyKnowledgeRevisionSourceSpan: { createMany: createSourceSpans },
    companyKnowledgeFigure: { createMany: createFigures },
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
      try {
        const result = await callback(tx);
        committedTransactions.push('committed');
        return result;
      } catch (error) {
        committedTransactions.push('rolled back');
        throw error;
      }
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
    getResult:
      options.getResult ??
      jest
        .fn()
        .mockResolvedValue(
          options.failAt === 'figures' ? figureResult() : doclingResult(),
        ),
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
    createRevision,
    createSourceSpans,
    aggregate,
    createFigures,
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
        if (sql.includes('FOR UPDATE'))
          return Promise.resolve([{ id: claimed.id }]);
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
          companyKnowledgeExtractionRevision: {
            aggregate: jest.Mock;
            create: jest.Mock;
          };
          companyKnowledgeRevisionSourceSpan: { createMany: jest.Mock };
          companyKnowledgeFigure: { createMany: jest.Mock };
          companyKnowledgeDoclingAttempt: Record<string, jest.Mock>;
        }) => Promise<unknown>,
      ) =>
        callback({
          $queryRaw: queryRaw,
          companyKnowledgeExtractionRevision: {
            aggregate: jest
              .fn()
              .mockResolvedValue({ _max: { revisionNumber: null } }),
            create: jest.fn().mockResolvedValue({ id: 71 }),
          },
          companyKnowledgeRevisionSourceSpan: {
            createMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
          companyKnowledgeFigure: {
            createMany: jest.fn().mockResolvedValue({ count: 0 }),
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
    const { worker, renew, complete, createRevision, statusGateway } =
      makeWorker(jest.fn(() => extraction.promise));

    const running = worker.trigger();
    await jest.advanceTimersByTimeAsync(20_000);
    expect(renew).toHaveBeenCalledTimes(1);

    extraction.resolve('complete extracted text');
    await running;

    expect(sqlOf(complete)).toContain("'READY_FOR_REVIEW'");
    expect(
      firstMockArgument<{ data: { text: string } }>(createRevision).data.text,
    ).toBe('complete extracted text');
    expect(createRevision.mock.invocationCallOrder[0]).toBeLessThan(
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
    ).toBeGreaterThan(createRevision.mock.invocationCallOrder[0]);
  });

  it('does not emit completion when its lease-guarded update affects no row', async () => {
    const { worker, statusGateway } = makeWorker(
      jest.fn().mockResolvedValue('complete extracted text'),
      { complete: jest.fn().mockResolvedValue([]) },
    );

    await worker.trigger();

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
      createRevision,
      createSourceSpans,
      createFigures,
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
    expect(doclingTasks.getResult).toHaveBeenCalledWith('docling-task-42');
    expect(createRevision).toHaveBeenCalledWith({
      data: {
        versionId: claimed.id,
        revisionNumber: 1,
        text: `${PAGE_ONE}# extracted Markdown`,
        sourceSha256: claimed.sha256,
        extractorVersion: 'company-knowledge-docling-task-port-v1',
        normalizationVersion: 'identity-v1',
        projectionVersion: 'docling-markdown-writer-v1',
        provenanceStatus: 'VERIFIED',
      },
      select: { id: true },
    });
    expect(createSourceSpans).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          revisionId: 71,
          ordinal: 1,
          sourceKind: 'DOCLING_ITEM',
          coordinateSystem: 'DOCLING_ITEM_CODEPOINT',
          sourceItemRef: '#/texts/0',
          sourceCharStart: 0,
          sourceCharEnd: 18,
          revisionStartUtf16: PAGE_ONE.length,
          revisionEndUtf16: PAGE_ONE.length + '# extracted Markdown'.length,
          pageNumber: 1,
          mappingStatus: 'VERIFIED',
        }),
      ],
    });
    expect(createFigures).not.toHaveBeenCalled();
    expect(sqlOf(queryRaw, 1)).toContain('FOR UPDATE');
    expect(sqlOf(queryRaw, 2)).toContain("'READY_FOR_REVIEW'");
    expect(sqlOf(executeRaw, 0)).toContain("'SUBMITTED'");
    expect(sqlOf(executeRaw, 2)).toContain("'COMPLETED'");
    expect(createSourceSpans.mock.invocationCallOrder[0]).toBeLessThan(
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

  it('fails the attempt as retryable when Docling definitely rejected the submission', async () => {
    const rejection = Object.assign(new Error('Docling submission failed'), {
      submissionOutcomeUnknown: false,
    });
    const { worker, doclingTasks, executeRaw, queryRaw, statusGateway } =
      makeDoclingWorker({ submit: jest.fn().mockRejectedValue(rejection) });

    await worker.trigger();

    expect(doclingTasks.submit).toHaveBeenCalledTimes(1);
    expect(doclingTasks.poll).not.toHaveBeenCalled();
    expect(sqlOf(queryRaw, 1)).toContain("'FAILED'");
    const attemptSql = sqlOf(executeRaw, 0);
    expect(attemptSql).toContain('SET "state" = \'FAILED\'');
    expect(attemptSql).toContain('"state" = \'SUBMITTING\'');
    expect(
      executeRaw.mock.calls.some((call) =>
        sqlFromCall(call).includes("'SUBMISSION_UNKNOWN'"),
      ),
    ).toBe(false);
    expect(statusGateway.emitStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'FAILED' }),
    );
  });

  it.each([
    ['an ambiguous transport error', { submissionOutcomeUnknown: true }],
    ['an unrecognised error', {}],
  ])('records an unknown submission outcome for %s', async (_label, extra) => {
    const error = Object.assign(new Error('submit failed'), extra);
    const { worker, executeRaw } = makeDoclingWorker({
      submit: jest.fn().mockRejectedValue(error),
    });

    await worker.trigger();

    expect(sqlOf(executeRaw, 0)).toContain("'SUBMISSION_UNKNOWN'");
  });

  it('reclaims a submitted task by polling its ID without another submission', async () => {
    const { worker, doclingTasks, createAttempt, createRevision } =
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
    expect(doclingTasks.getResult).toHaveBeenCalledWith('existing-task');
    expect(createRevision).toHaveBeenCalled();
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
    const { worker, createRevision, queryRaw, executeRaw, statusGateway } =
      makeDoclingWorker({
        getResult: jest.fn().mockResolvedValue(doclingResult(' \n\t ')),
      });

    await worker.trigger();

    expect(createRevision).not.toHaveBeenCalled();
    expect(sqlOf(queryRaw, 1)).not.toContain("'READY_FOR_REVIEW'");
    expect(sqlOf(queryRaw, 1)).toContain("'FAILED'");
    expect(sqlOf(executeRaw, 2)).toContain("'FAILED'");
    expect(statusGateway.emitStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'FAILED' }),
    );
  });

  it('rolls back completion writes when figure persistence fails', async () => {
    const createFigures = jest
      .fn()
      .mockRejectedValue(new Error('figure persistence failed'));
    const {
      worker,
      executeRaw,
      queryRaw,
      statusGateway,
      committedTransactions,
    } = makeDoclingWorker({
      createFigures,
      getResult: jest.fn().mockResolvedValue(figureResult()),
    });

    await worker.trigger();

    expect(committedTransactions).toEqual(['committed', 'rolled back']);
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

  it('verifies rendered items and keeps skipped furniture provenance unverified', async () => {
    const result = doclingResult(
      'Hello',
      rawDoclingDocument(['#/texts/0', '#/texts/1'], {
        texts: [
          textItem(0, 'Hello'),
          textItem(1, 'furniture', { contentLayer: 'furniture' }),
        ],
      }),
    );
    const { worker, createRevision, createSourceSpans } = makeDoclingWorker({
      getResult: jest.fn().mockResolvedValue(result),
    });

    await worker.trigger();

    expect(
      firstMockArgument<{ data: Record<string, unknown> }>(createRevision).data,
    ).toMatchObject({
      text: `${PAGE_ONE}Hello`,
      provenanceStatus: 'VERIFIED',
    });
    expect(
      firstMockArgument<{ data: Array<Record<string, unknown>> }>(
        createSourceSpans,
      ).data,
    ).toMatchObject([
      {
        sourceItemRef: '#/texts/0',
        sourceCharStart: 0,
        sourceCharEnd: 5,
        revisionStartUtf16: PAGE_ONE.length,
        revisionEndUtf16: PAGE_ONE.length + 5,
        mappingStatus: 'VERIFIED',
      },
      {
        sourceItemRef: '#/texts/1',
        sourceCharStart: 0,
        sourceCharEnd: 9,
        revisionStartUtf16: null,
        revisionEndUtf16: null,
        mappingStatus: 'UNVERIFIED',
      },
    ]);
  });

  it('falls back to Docling Markdown with unverified page references when nothing renders', async () => {
    const result = doclingResult(
      'Table output',
      rawDoclingDocument(['#/tables/0'], {
        tables: [
          {
            self_ref: '#/tables/0',
            label: 'table',
            children: [],
            prov: [provenanceAssertion([2, 5])],
          },
        ],
      }),
    );
    const { worker, createRevision, createSourceSpans } = makeDoclingWorker({
      getResult: jest.fn().mockResolvedValue(result),
    });

    await worker.trigger();

    expect(
      firstMockArgument<{ data: Record<string, unknown> }>(createRevision).data,
    ).toMatchObject({
      text: 'Table output',
      projectionVersion: 'docling-canonical-markdown-v1',
      provenanceStatus: 'PARTIAL',
    });
    expect(
      firstMockArgument<{ data: Array<Record<string, unknown>> }>(
        createSourceSpans,
      ).data,
    ).toMatchObject([
      {
        sourceItemRef: '#/tables/0',
        sourceCharStart: 2,
        sourceCharEnd: 5,
        revisionStartUtf16: null,
        revisionEndUtf16: null,
        pageNumber: 1,
        mappingStatus: 'UNVERIFIED',
      },
    ]);
  });

  it('retains Markdown with unavailable structured provenance', async () => {
    const result = doclingResult('usable Markdown', {
      schema_name: 'not-a-DoclingDocument',
    });
    const { worker, createRevision, createSourceSpans, createFigures } =
      makeDoclingWorker({
        getResult: jest.fn().mockResolvedValue(result),
      });

    await worker.trigger();

    expect(
      firstMockArgument<{ data: Record<string, unknown> }>(createRevision).data,
    ).toMatchObject({
      text: 'usable Markdown',
      projectionVersion: 'docling-canonical-markdown-v1',
      provenanceStatus: 'UNAVAILABLE',
    });
    expect(createSourceSpans).not.toHaveBeenCalled();
    expect(createFigures).not.toHaveBeenCalled();
  });

  it("writes its own Markdown from the structure instead of copying Docling's", async () => {
    const { worker, createRevision } = makeDoclingWorker({
      getResult: jest.fn().mockResolvedValue(
        doclingResult(
          'upstream Markdown',
          rawDoclingDocument(['#/texts/0'], {
            texts: [textItem(0, 'structured source text')],
          }),
        ),
      ),
    });

    await worker.trigger();

    expect(
      firstMockArgument<{ data: Record<string, unknown> }>(createRevision).data,
    ).toMatchObject({
      text: `${PAGE_ONE}structured source text`,
      provenanceStatus: 'VERIFIED',
    });
  });

  it('persists figure rows with the generated description for review', async () => {
    const { worker, createRevision, createSourceSpans, createFigures } =
      makeDoclingWorker({
        getResult: jest.fn().mockResolvedValue(figureResult()),
      });

    await worker.trigger();

    const revision = firstMockArgument<{ data: { text: string } }>(
      createRevision,
    ).data;
    expect(revision.text).toContain('<!-- figure:fig-1 page=1 -->');
    expect(revision.text).toContain('Description: A network diagram.');
    expect(createFigures).toHaveBeenCalledWith({
      data: [
        {
          revisionId: 71,
          figureKey: 'fig-1',
          ordinal: 1,
          sourceItemRef: '#/pictures/0',
          pageNumber: 1,
          boundingBox: { l: 10, t: 10, r: 40, b: 20, coordOrigin: 'TOPLEFT' },
          caption: null,
          classification: 'flow_chart',
          generatedDescription: 'A network diagram.',
          description: 'A network diagram.',
        },
      ],
    });
    expect(
      firstMockArgument<{ data: Array<Record<string, unknown>> }>(
        createSourceSpans,
      ).data,
    ).toMatchObject([
      {
        sourceItemRef: '#/pictures/0',
        sourceCharStart: 0,
        sourceCharEnd: 0,
        revisionStartUtf16: PAGE_ONE.length,
        revisionEndUtf16: revision.text.length,
        mappingStatus: 'VERIFIED',
      },
    ]);
  });

  it('persists astral Unicode and repeated text with assertion-specific UTF-16 offsets', async () => {
    const astralResult = doclingResult(
      'A😀B',
      rawDoclingDocument(['#/texts/0'], {
        texts: [textItem(0, 'A😀B')],
      }),
    );
    const astral = makeDoclingWorker({
      getResult: jest.fn().mockResolvedValue(astralResult),
    });
    await astral.worker.trigger();
    expect(
      firstMockArgument<{ data: Array<Record<string, unknown>> }>(
        astral.createSourceSpans,
      ).data[0],
    ).toMatchObject({
      sourceCharStart: 0,
      sourceCharEnd: 3,
      revisionStartUtf16: PAGE_ONE.length,
      revisionEndUtf16: PAGE_ONE.length + 4,
      mappingStatus: 'VERIFIED',
    });

    const repeatedResult = doclingResult(
      'repeat\n\nrepeat',
      rawDoclingDocument(['#/texts/0', '#/texts/1'], {
        texts: [textItem(0, 'repeat'), textItem(1, 'repeat')],
      }),
    );
    const repeated = makeDoclingWorker({
      getResult: jest.fn().mockResolvedValue(repeatedResult),
    });
    await repeated.worker.trigger();
    expect(
      firstMockArgument<{ data: Array<Record<string, unknown>> }>(
        repeated.createSourceSpans,
      ).data,
    ).toMatchObject([
      { sourceItemRef: '#/texts/0', revisionStartUtf16: PAGE_ONE.length },
      { sourceItemRef: '#/texts/1', revisionStartUtf16: PAGE_ONE.length + 8 },
    ]);
  });

  it('chooses the next revision number while holding the version lock', async () => {
    const { worker, aggregate, createRevision } = makeDoclingWorker({
      existingRevisionNumber: 4,
    });

    await worker.trigger();

    expect(aggregate).toHaveBeenCalledWith({
      where: { versionId: claimed.id },
      _max: { revisionNumber: true },
    });
    expect(
      firstMockArgument<{ data: Record<string, unknown> }>(createRevision).data
        .revisionNumber,
    ).toBe(5);
  });

  it('creates identity source provenance for local text and none for local PDFs', async () => {
    const text = 'Exact text 😀\n';
    const textClaim = jest.fn().mockResolvedValue([
      {
        ...claimed,
        contentType: 'text/markdown',
        previousStatus: 'UPLOADED',
      },
    ]);
    const textWorker = makeWorker(jest.fn().mockResolvedValue(text), {
      claim: textClaim,
    });
    await textWorker.worker.trigger();
    expect(
      firstMockArgument<{ data: Record<string, unknown> }>(
        textWorker.createRevision,
      ).data,
    ).toMatchObject({
      text,
      extractorVersion: 'company-knowledge-local-text-v1',
      normalizationVersion: 'identity-v1',
      projectionVersion: 'not-applicable-v1',
      provenanceStatus: 'VERIFIED',
    });
    expect(
      firstMockArgument<{ data: Array<Record<string, unknown>> }>(
        textWorker.createSourceSpans,
      ).data[0],
    ).toMatchObject({
      sourceKind: 'TEXT_FILE',
      coordinateSystem: 'REVISION_UTF16',
      sourceCharStart: 0,
      sourceCharEnd: text.length,
      revisionStartUtf16: 0,
      revisionEndUtf16: text.length,
      mappingStatus: 'VERIFIED',
    });

    const pdfClaim = jest.fn().mockResolvedValue([
      {
        ...claimed,
        contentType: 'application/pdf',
        previousStatus: 'UPLOADED',
      },
    ]);
    const pdfWorker = makeWorker(jest.fn().mockResolvedValue('PDF text'), {
      claim: pdfClaim,
    });
    await pdfWorker.worker.trigger();
    expect(
      firstMockArgument<{ data: Record<string, unknown> }>(
        pdfWorker.createRevision,
      ).data,
    ).toMatchObject({
      text: 'PDF text',
      extractorVersion: 'company-knowledge-local-pdf-text-v1',
      projectionVersion: 'not-applicable-v1',
      provenanceStatus: 'UNAVAILABLE',
    });
    expect(pdfWorker.createSourceSpans).not.toHaveBeenCalled();
  });

  it.each([
    'revision',
    'source spans',
    'figures',
    'attempt',
    'version',
  ] as const)(
    'rolls back the complete revision transaction when %s persistence fails',
    async (failAt) => {
      const {
        worker,
        committedTransactions,
        queryRaw,
        executeRaw,
        statusGateway,
      } = makeDoclingWorker({ failAt });

      await worker.trigger();

      expect(committedTransactions).toEqual(['committed', 'rolled back']);
      expect(statusGateway.emitStatus).toHaveBeenCalledTimes(1);
      expect(
        queryRaw.mock.calls.some((call) =>
          sqlFromCall(call).includes("'READY_FOR_REVIEW'"),
        ),
      ).toBe(failAt === 'version');
      if (failAt === 'revision' || failAt === 'source spans') {
        expect(
          executeRaw.mock.calls.some((call) =>
            sqlFromCall(call).includes("'COMPLETED'"),
          ),
        ).toBe(false);
      }
    },
  );

  it('does not create revisions or spans when the final ownership lock is stale', async () => {
    const {
      worker,
      createRevision,
      createSourceSpans,
      createFigures,
      executeRaw,
      statusGateway,
    } = makeDoclingWorker({ owned: false });

    await worker.trigger();

    expect(createRevision).not.toHaveBeenCalled();
    expect(createSourceSpans).not.toHaveBeenCalled();
    expect(createFigures).not.toHaveBeenCalled();
    expect(
      executeRaw.mock.calls.some((call) =>
        sqlFromCall(call).includes("'COMPLETED'"),
      ),
    ).toBe(false);
    expect(statusGateway.emitStatus).toHaveBeenCalledTimes(1);
  });
});
