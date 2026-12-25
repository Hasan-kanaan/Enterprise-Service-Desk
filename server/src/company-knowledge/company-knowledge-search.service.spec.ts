import type { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import {
  CompanyKnowledgeEmbeddingError,
  type CompanyKnowledgeEmbeddingProvider,
} from './company-knowledge-embedding.provider';
import type { CompanyKnowledgeRerankProvider } from './company-knowledge-rerank.provider';
import {
  type CompanyKnowledgeSearchCandidate,
  CompanyKnowledgeSearchService,
  ADMIN_AUDIENCES,
  applyCompanyKnowledgeRerank,
  fuseCompanyKnowledgeSearchResults,
} from './company-knowledge-search.service';

function candidate(chunkId: number): CompanyKnowledgeSearchCandidate {
  return {
    chunkId,
    documentId: 1,
    documentTitle: 'VPN Policy',
    versionId: 2,
    versionNumber: 1,
    revisionId: 3,
    ordinal: chunkId,
    sectionPath: ['Access', 7],
    text: `chunk ${chunkId}`,
    pageStart: null,
    pageEnd: null,
    figureKeys: [],
  };
}

describe('fuseCompanyKnowledgeSearchResults', () => {
  it('ranks chunks found by both retrievers above single-list matches', () => {
    const results = fuseCompanyKnowledgeSearchResults(
      [candidate(1), candidate(2)],
      [
        { ...candidate(3), similarity: 0.9 },
        { ...candidate(2), similarity: 0.8 },
      ],
      10,
    );
    expect(results.map((result) => result.chunkId)).toEqual([2, 1, 3]);
    expect(results[0]).toMatchObject({
      keywordRank: 2,
      semanticRank: 2,
      similarity: 0.8,
      sectionPath: ['Access'],
      relevance: null,
    });
    expect(results[0].score).toBeCloseTo(2 / 62);
  });

  it('breaks score ties by chunk id and applies the limit', () => {
    const results = fuseCompanyKnowledgeSearchResults(
      [candidate(9)],
      [{ ...candidate(4), similarity: 0.5 }],
      1,
    );
    expect(results.map((result) => result.chunkId)).toEqual([4]);
  });
});

describe('applyCompanyKnowledgeRerank', () => {
  it('sorts by grade, keeps fused order for ties and drops grade 0', () => {
    const fused = fuseCompanyKnowledgeSearchResults(
      [candidate(1), candidate(2), candidate(3), candidate(4)],
      [],
      10,
    );
    const results = applyCompanyKnowledgeRerank(fused, [2, 0, 3, 2], 10);
    expect(results.map((result) => [result.chunkId, result.relevance])).toEqual(
      [
        [3, 3],
        [1, 2],
        [4, 2],
      ],
    );
  });
});

describe('CompanyKnowledgeSearchService', () => {
  function makeService(
    options: {
      embeddingsEnabled?: boolean;
      embedQuery?: jest.Mock;
      rerankEnabled?: boolean;
      rerank?: jest.Mock;
    } = {},
  ) {
    const queryRaw = jest.fn((template: readonly string[] | Prisma.Sql) => {
      if ('strings' in template)
        return Promise.resolve([
          { id: 1, score: 1, coverage: 1, titleMatches: 0, occurrences: 1 },
        ]);
      const sql = template.join(' ');
      if (sql.includes('OPERATOR(public.<=>)'))
        return Promise.resolve([{ ...candidate(2), similarity: '0.75' }]);
      return Promise.resolve([candidate(1)]);
    });
    const embedQuery =
      options.embedQuery ?? jest.fn().mockResolvedValue([0.1, 0.2]);
    const rerank = options.rerank ?? jest.fn().mockResolvedValue([3, 1]);
    const service = new CompanyKnowledgeSearchService(
      { $queryRaw: queryRaw } as unknown as PrismaService,
      {
        enabled: options.embeddingsEnabled ?? true,
        model: 'gemini-embedding-2',
        embedQuery,
      } as unknown as CompanyKnowledgeEmbeddingProvider,
      {
        enabled: options.rerankEnabled ?? true,
        rerank,
      } as unknown as CompanyKnowledgeRerankProvider,
    );
    return { service, queryRaw, embedQuery, rerank };
  }

  it('returns nothing for a blank query without touching the database', async () => {
    const { service, queryRaw, embedQuery } = makeService();
    await expect(
      service.search({ audiences: ADMIN_AUDIENCES, query: '   ' }),
    ).resolves.toEqual({
      query: '',
      mode: 'keyword',
      keywordOnlyReason: null,
      reranked: false,
      results: [],
    });
    expect(queryRaw).not.toHaveBeenCalled();
    expect(embedQuery).not.toHaveBeenCalled();
  });

  it('runs hybrid search and reranks the fused results', async () => {
    const { service, embedQuery, rerank } = makeService();
    const response = await service.search({
      audiences: ADMIN_AUDIENCES,
      query: '  vpn \n client ',
    });
    expect(embedQuery).toHaveBeenCalledWith('vpn client');
    expect(rerank).toHaveBeenCalledWith('vpn client', [
      { title: 'VPN Policy > Access', text: 'chunk 1' },
      { title: 'VPN Policy > Access', text: 'chunk 2' },
    ]);
    expect(response).toMatchObject({
      mode: 'hybrid',
      keywordOnlyReason: null,
      reranked: true,
    });
    expect(
      response.results.map((result) => [
        result.chunkId,
        result.relevance,
        result.similarity,
      ]),
    ).toEqual([
      [1, 3, null],
      [2, 1, 0.75],
    ]);
  });

  it('falls back to keyword search when the query cannot be embedded', async () => {
    const { service, queryRaw } = makeService({
      embedQuery: jest.fn().mockRejectedValue(new Error('quota')),
      rerankEnabled: false,
    });
    const response = await service.search({
      audiences: ADMIN_AUDIENCES,
      query: 'vpn',
    });
    expect(queryRaw).toHaveBeenCalledTimes(3);
    expect(response).toMatchObject({
      mode: 'keyword',
      keywordOnlyReason: 'UNAVAILABLE',
      reranked: false,
    });
    expect(response.results.map((result) => result.chunkId)).toEqual([1]);
  });

  it('skips embedding when embeddings are disabled', async () => {
    const { service, embedQuery } = makeService({
      embeddingsEnabled: false,
      rerankEnabled: false,
    });
    await expect(
      service.search({ audiences: ADMIN_AUDIENCES, query: 'vpn' }),
    ).resolves.toMatchObject({
      mode: 'keyword',
      keywordOnlyReason: 'NOT_SET_UP',
    });
    expect(embedQuery).not.toHaveBeenCalled();
  });

  it('uses ranked words in hybrid mode only when asked', async () => {
    const { service, queryRaw } = makeService({ rerankEnabled: false });
    const ranked = () =>
      queryRaw.mock.calls.filter(([template]) => 'strings' in template).length;
    await service.search({ audiences: ADMIN_AUDIENCES, query: 'vpn' });
    expect(ranked()).toBe(0);
    await service.search({
      audiences: ADMIN_AUDIENCES,
      query: 'vpn',
      hybridWords: 'ranked',
    });
    expect(ranked()).toBe(1);
  });

  it('says when the AI limit is the reason for keyword search', async () => {
    const { service } = makeService({
      embedQuery: jest
        .fn()
        .mockRejectedValue(new CompanyKnowledgeEmbeddingError('quota', 429)),
      rerankEnabled: false,
    });
    await expect(
      service.search({ audiences: ADMIN_AUDIENCES, query: 'vpn' }),
    ).resolves.toMatchObject({
      mode: 'keyword',
      keywordOnlyReason: 'LIMIT_REACHED',
    });
  });

  it('keeps the fused order when reranking fails', async () => {
    const { service } = makeService({
      rerank: jest.fn().mockRejectedValue(new Error('timeout')),
    });
    const response = await service.search({
      audiences: ADMIN_AUDIENCES,
      query: 'vpn',
      limit: 1,
    });
    expect(response.reranked).toBe(false);
    expect(response.results).toHaveLength(1);
    expect(response.results[0].relevance).toBeNull();
  });

  it('clamps the limit to the allowed range', async () => {
    const { service } = makeService({ rerankEnabled: false });
    const response = await service.search({
      audiences: ADMIN_AUDIENCES,
      query: 'vpn',
      limit: 0,
    });
    expect(response.results).toHaveLength(1);
  });
});
