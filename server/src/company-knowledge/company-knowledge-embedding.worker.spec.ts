import { PrismaService } from '../prisma/prisma.service';
import {
  CompanyKnowledgeEmbeddingError,
  CompanyKnowledgeEmbeddingProvider,
} from './company-knowledge-embedding.provider';
import {
  CompanyKnowledgeEmbeddingBudget,
  CompanyKnowledgeEmbeddingWorker,
  companyKnowledgeEmbeddingLimits,
} from './company-knowledge-embedding.worker';

const limits = { batchSize: 2, requestsPerMinute: 10, chunksPerDay: 100 };

function sqlOf(call: unknown[]): string {
  return (call[0] as TemplateStringsArray).join(' ');
}

function makeWorker(
  options: {
    pendingBatches?: Array<
      Array<{ id: number; text: string; sectionPath: unknown }>
    >;
    embed?: jest.Mock;
    owned?: boolean;
    storeFails?: boolean;
    attempts?: number;
    budget?: typeof limits;
  } = {},
) {
  const batches = [...(options.pendingBatches ?? [])];
  const queryRaw = jest.fn((template: TemplateStringsArray) => {
    const sql = template.join(' ');
    if (sql.includes('WITH candidate'))
      return Promise.resolve([
        { id: 12, documentId: 3, revisionId: 71, title: 'VPN Policy' },
      ]);
    if (sql.includes('FROM "CompanyKnowledgeChunk" chunk'))
      return Promise.resolve(batches.shift() ?? []);
    if (sql.includes('"searchIndexAttempts" + 1'))
      return Promise.resolve([{ attempts: options.attempts ?? 1 }]);
    if (sql.includes('SET "searchIndexStatus"'))
      return Promise.resolve([
        { processingStartedAt: null, updatedAt: new Date('2026-01-01') },
      ]);
    return Promise.resolve([]);
  });
  const executeRaw = jest.fn().mockResolvedValue(1);
  const txQueryRaw = jest
    .fn()
    .mockResolvedValue(options.owned === false ? [] : [{ id: 12 }]);
  const txExecuteRaw = options.storeFails
    ? jest.fn().mockRejectedValue(new Error('append-only'))
    : jest.fn().mockResolvedValue(1);
  const prisma = {
    $queryRaw: queryRaw,
    $executeRaw: executeRaw,
    $transaction: (
      callback: (db: {
        $queryRaw: jest.Mock;
        $executeRaw: jest.Mock;
      }) => Promise<unknown>,
    ) => callback({ $queryRaw: txQueryRaw, $executeRaw: txExecuteRaw }),
  } as unknown as PrismaService;
  const embed =
    options.embed ??
    jest.fn((documents: unknown[]) =>
      Promise.resolve(documents.map(() => [0.1, 0.2])),
    );
  const provider = {
    enabled: true,
    model: 'gemini-embedding-2',
    embedDocuments: embed,
  } as unknown as CompanyKnowledgeEmbeddingProvider;
  const emitStatus = jest.fn().mockResolvedValue(undefined);
  const worker = new CompanyKnowledgeEmbeddingWorker(
    prisma,
    provider,
    { emitStatus } as never,
    options.budget ?? limits,
  );
  return { worker, queryRaw, executeRaw, txExecuteRaw, embed, emitStatus };
}

describe('Company Knowledge embedding limits', () => {
  it('uses cautious defaults and validates overrides', () => {
    expect(companyKnowledgeEmbeddingLimits({})).toEqual({
      batchSize: 50,
      requestsPerMinute: 10,
      chunksPerDay: 1_000,
    });
    expect(
      companyKnowledgeEmbeddingLimits({
        COMPANY_KNOWLEDGE_EMBEDDING_BATCH_SIZE: '100',
        COMPANY_KNOWLEDGE_EMBEDDING_REQUESTS_PER_MINUTE: '60',
        COMPANY_KNOWLEDGE_EMBEDDING_CHUNKS_PER_DAY: '5000',
      }),
    ).toEqual({ batchSize: 100, requestsPerMinute: 60, chunksPerDay: 5_000 });
    expect(() =>
      companyKnowledgeEmbeddingLimits({
        COMPANY_KNOWLEDGE_EMBEDDING_BATCH_SIZE: '101',
      }),
    ).toThrow('COMPANY_KNOWLEDGE_EMBEDDING_BATCH_SIZE');
  });

  it('waits when the per-minute or per-day budget would be exceeded', () => {
    const budget = new CompanyKnowledgeEmbeddingBudget({
      batchSize: 10,
      requestsPerMinute: 2,
      chunksPerDay: 15,
    });
    const now = 1_000_000;
    expect(budget.waitFor(10, now)).toBe(0);
    budget.consume(10);
    expect(budget.waitFor(10, now)).toBeGreaterThan(0); // 20 > 15 chunks/day
    expect(budget.waitFor(5, now)).toBe(0);
    budget.consume(5);
    expect(budget.waitFor(1, now)).toBe(60_000); // third request this minute
  });
});

describe('CompanyKnowledgeEmbeddingWorker', () => {
  it('embeds pending chunks in batches and marks the version searchable', async () => {
    const { worker, embed, txExecuteRaw, queryRaw, emitStatus } = makeWorker({
      pendingBatches: [
        [
          { id: 1, text: 'one', sectionPath: ['Scope'] },
          { id: 2, text: 'two', sectionPath: [] },
        ],
        [{ id: 3, text: 'three', sectionPath: null }],
      ],
    });

    await worker.trigger();

    expect(embed).toHaveBeenNthCalledWith(1, [
      { title: 'VPN Policy > Scope', text: 'one' },
      { title: 'VPN Policy', text: 'two' },
    ]);
    expect(embed).toHaveBeenNthCalledWith(2, [
      { title: 'VPN Policy', text: 'three' },
    ]);
    const vectorWrites = txExecuteRaw.mock.calls.filter((call: unknown[]) =>
      sqlOf(call).includes('INSERT INTO "CompanyKnowledgeChunkEmbedding"'),
    );
    expect(vectorWrites).toHaveLength(3);
    expect((vectorWrites[0] as unknown[]).slice(1)).toEqual([
      1,
      71,
      'gemini-embedding-2',
      '[0.1,0.2]',
    ]);
    const finish = queryRaw.mock.calls.find((call: unknown[]) =>
      sqlOf(call).includes('SET "searchIndexStatus"'),
    )!;
    expect(finish).toContain('READY');
    expect(emitStatus).toHaveBeenCalledWith(
      expect.objectContaining({ versionId: 12, status: 'PUBLISHED' }),
    );
  });

  it('postpones the version when Gemini reports a quota limit', async () => {
    const { worker, executeRaw, emitStatus } = makeWorker({
      pendingBatches: [[{ id: 1, text: 'one', sectionPath: [] }]],
      embed: jest
        .fn()
        .mockRejectedValue(
          new CompanyKnowledgeEmbeddingError('quota', 429, 20_000),
        ),
    });

    await worker.trigger();

    const postpone = (executeRaw.mock.calls as unknown[][]).find((call) =>
      sqlOf(call).includes('"searchIndexNextAttemptAt"'),
    )!;
    expect(postpone).toContain(20_000);
    expect(emitStatus).not.toHaveBeenCalled();
  });

  it('postpones when the local budget is used up, without calling Gemini', async () => {
    const { worker, embed, executeRaw } = makeWorker({
      pendingBatches: [[{ id: 1, text: 'one', sectionPath: [] }]],
      budget: { batchSize: 2, requestsPerMinute: 10, chunksPerDay: 0 },
    });

    await worker.trigger();

    expect(embed).not.toHaveBeenCalled();
    expect(
      executeRaw.mock.calls.some((call: unknown[]) =>
        sqlOf(call).includes('"searchIndexNextAttemptAt"'),
      ),
    ).toBe(true);
  });

  it('fails the search setup after the last allowed attempt', async () => {
    const { worker, queryRaw, emitStatus } = makeWorker({
      pendingBatches: [[{ id: 1, text: 'one', sectionPath: [] }]],
      embed: jest
        .fn()
        .mockRejectedValue(
          new CompanyKnowledgeEmbeddingError('unavailable', 503),
        ),
      attempts: 5,
    });

    await worker.trigger();

    const finish = queryRaw.mock.calls.find((call: unknown[]) =>
      sqlOf(call).includes('SET "searchIndexStatus"'),
    )!;
    expect(finish).toContain('FAILED');
    expect(finish).toContain('The embedding service is unavailable.');
    expect(emitStatus).toHaveBeenCalled();
  });

  it('fails immediately when the key or model is rejected', async () => {
    const { worker, queryRaw } = makeWorker({
      pendingBatches: [[{ id: 1, text: 'one', sectionPath: [] }]],
      embed: jest
        .fn()
        .mockRejectedValue(new CompanyKnowledgeEmbeddingError('rejected', 403)),
      attempts: 1,
    });

    await worker.trigger();

    const finish = queryRaw.mock.calls.find((call: unknown[]) =>
      sqlOf(call).includes('SET "searchIndexStatus"'),
    )!;
    expect(finish).toContain('FAILED');
  });

  it('stores nothing once the version is no longer published or owned', async () => {
    const { worker, txExecuteRaw, emitStatus } = makeWorker({
      pendingBatches: [[{ id: 1, text: 'one', sectionPath: [] }]],
      owned: false,
    });

    await worker.trigger();

    expect(txExecuteRaw).not.toHaveBeenCalled();
    expect(emitStatus).not.toHaveBeenCalled();
  });

  it('counts a storage failure as an attempt instead of re-calling Gemini', async () => {
    const { worker, embed, queryRaw, executeRaw } = makeWorker({
      pendingBatches: [
        [{ id: 1, text: 'one', sectionPath: [] }],
        [{ id: 1, text: 'one', sectionPath: [] }],
      ],
      storeFails: true,
      attempts: 1,
    });

    await worker.trigger();

    expect(embed).toHaveBeenCalledTimes(1);
    expect(
      (queryRaw.mock.calls as unknown[][]).some((call) =>
        sqlOf(call).includes('"searchIndexAttempts" + 1'),
      ),
    ).toBe(true);
    expect(
      (executeRaw.mock.calls as unknown[][]).some((call) =>
        sqlOf(call).includes('"searchIndexNextAttemptAt"'),
      ),
    ).toBe(true);
  });
});
