import { Injectable, Logger } from '@nestjs/common';
import {
  CompanyKnowledgeAudience,
  Prisma,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CompanyKnowledgeEmbeddingError,
  CompanyKnowledgeEmbeddingProvider,
} from './company-knowledge-embedding.provider';
import {
  rankByKeywords,
  type RankedEntry,
} from '../common/search/keyword-ranking';
import { CompanyKnowledgeRerankProvider } from './company-knowledge-rerank.provider';

export const COMPANY_KNOWLEDGE_SEARCH_DEFAULT_LIMIT = 10;
export const COMPANY_KNOWLEDGE_SEARCH_MAX_LIMIT = 20;
export const COMPANY_KNOWLEDGE_SEARCH_MAX_QUERY_LENGTH = 500;
export const COMPANY_KNOWLEDGE_SEARCH_CANDIDATES = 50;
export const COMPANY_KNOWLEDGE_SEARCH_RRF_K = 60;
export const COMPANY_KNOWLEDGE_SEARCH_RERANK_POOL = 20;
export const COMPANY_KNOWLEDGE_MIN_COVERAGE = 0.25;

export const ADMIN_AUDIENCES: readonly CompanyKnowledgeAudience[] = [
  CompanyKnowledgeAudience.EVERYONE,
  CompanyKnowledgeAudience.SUPPORT,
  CompanyKnowledgeAudience.ADMINS,
];
export const SUPPORT_AUDIENCES: readonly CompanyKnowledgeAudience[] = [
  CompanyKnowledgeAudience.EVERYONE,
  CompanyKnowledgeAudience.SUPPORT,
];
export const EVERYONE_AUDIENCES: readonly CompanyKnowledgeAudience[] = [
  CompanyKnowledgeAudience.EVERYONE,
];

export type CompanyKnowledgeSearchMode = 'hybrid' | 'keyword';
export type KeywordOnlyReason = 'NOT_SET_UP' | 'LIMIT_REACHED' | 'UNAVAILABLE';

export interface CompanyKnowledgeSearchOptions {
  query: string;
  audiences: readonly CompanyKnowledgeAudience[];
  limit?: number;
  rerankQuery?: string;
  hybridWords?: 'exact' | 'ranked';
}

export interface CompanyKnowledgeSearchCandidate {
  chunkId: number;
  documentId: number;
  documentTitle: string;
  versionId: number;
  versionNumber: number;
  revisionId: number;
  ordinal: number;
  sectionPath: unknown;
  text: string;
  pageStart: number | null;
  pageEnd: number | null;
  figureKeys: string[];
}

type SemanticCandidate = CompanyKnowledgeSearchCandidate & {
  similarity: number;
};

export interface CompanyKnowledgeSearchResult {
  chunkId: number;
  documentId: number;
  documentTitle: string;
  versionId: number;
  versionNumber: number;
  revisionId: number;
  sectionPath: string[];
  text: string;
  pageStart: number | null;
  pageEnd: number | null;
  figureKeys: string[];
  score: number;
  keywordRank: number | null;
  semanticRank: number | null;
  similarity: number | null;
  relevance: number | null;
}

export interface CompanyKnowledgeSearchResponse {
  query: string;
  mode: CompanyKnowledgeSearchMode;
  keywordOnlyReason: KeywordOnlyReason | null;
  reranked: boolean;
  results: CompanyKnowledgeSearchResult[];
}

export function keywordOnlyReasonOf(error: unknown): KeywordOnlyReason {
  return error instanceof CompanyKnowledgeEmbeddingError &&
    error.kind === 'quota'
    ? 'LIMIT_REACHED'
    : 'UNAVAILABLE';
}

function sectionPathOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((part): part is string => typeof part === 'string')
    : [];
}

function vectorLiteral(values: readonly number[]): string {
  return `[${values.join(',')}]`;
}

export function fuseCompanyKnowledgeSearchResults(
  keyword: readonly CompanyKnowledgeSearchCandidate[],
  semantic: readonly SemanticCandidate[],
  limit: number,
  k = COMPANY_KNOWLEDGE_SEARCH_RRF_K,
): CompanyKnowledgeSearchResult[] {
  const merged = new Map<number, CompanyKnowledgeSearchResult>();
  const entry = (candidate: CompanyKnowledgeSearchCandidate) => {
    let result = merged.get(candidate.chunkId);
    if (!result) {
      result = {
        chunkId: candidate.chunkId,
        documentId: candidate.documentId,
        documentTitle: candidate.documentTitle,
        versionId: candidate.versionId,
        versionNumber: candidate.versionNumber,
        revisionId: candidate.revisionId,
        sectionPath: sectionPathOf(candidate.sectionPath),
        text: candidate.text,
        pageStart: candidate.pageStart,
        pageEnd: candidate.pageEnd,
        figureKeys: candidate.figureKeys,
        score: 0,
        keywordRank: null,
        semanticRank: null,
        similarity: null,
        relevance: null,
      };
      merged.set(candidate.chunkId, result);
    }
    return result;
  };
  keyword.forEach((candidate, index) => {
    const result = entry(candidate);
    if (result.keywordRank !== null) return;
    result.keywordRank = index + 1;
    result.score += 1 / (k + index + 1);
  });
  semantic.forEach((candidate, index) => {
    const result = entry(candidate);
    if (result.semanticRank !== null) return;
    result.semanticRank = index + 1;
    result.similarity = candidate.similarity;
    result.score += 1 / (k + index + 1);
  });
  const bestRank = (result: CompanyKnowledgeSearchResult) =>
    Math.min(
      result.keywordRank ?? Number.POSITIVE_INFINITY,
      result.semanticRank ?? Number.POSITIVE_INFINITY,
    );
  return [...merged.values()]
    .sort(
      (a, b) =>
        b.score - a.score || bestRank(a) - bestRank(b) || a.chunkId - b.chunkId,
    )
    .slice(0, limit);
}

export function applyCompanyKnowledgeRerank(
  results: readonly CompanyKnowledgeSearchResult[],
  relevance: readonly number[],
  limit: number,
): CompanyKnowledgeSearchResult[] {
  return results
    .map((result, index) => ({ ...result, relevance: relevance[index] }))
    .filter((result) => result.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, limit);
}

const ELIGIBLE_CHUNKS = Prisma.sql`
  FROM "CompanyKnowledgeDocumentVersion" version
  JOIN "CompanyKnowledgeDocument" document
    ON document."id" = version."documentId"
  JOIN "CompanyKnowledgeChunk" chunk
    ON chunk."revisionId" = version."approvedExtractionRevisionId"
   AND chunk."runId" = (
         SELECT max(run."id")
         FROM "CompanyKnowledgeChunkingRun" run
         WHERE run."revisionId" = version."approvedExtractionRevisionId"
       )
`;

const ELIGIBLE_VERSION = Prisma.sql`
  version."status" = 'PUBLISHED'
  AND version."searchIndexStatus" = 'READY'
  AND version."approvedExtractionRevisionId" IS NOT NULL
`;

const readableBy = (audiences: readonly CompanyKnowledgeAudience[]) =>
  Prisma.sql`document."audience" = ANY(${[...audiences]}::"CompanyKnowledgeAudience"[])`;

const eligibleFor = (
  audiences: readonly CompanyKnowledgeAudience[],
) => Prisma.sql`
  ${ELIGIBLE_VERSION}
  AND ${readableBy(audiences)}
`;

const searchVocabulary = (
  audiences: readonly CompanyKnowledgeAudience[],
) => Prisma.sql`(
  SELECT known."word" AS word
  FROM "CompanyKnowledgeWord" known
  JOIN "CompanyKnowledgeDocumentVersion" version
    ON version."id" = known."versionId"
  JOIN "CompanyKnowledgeDocument" document
    ON document."id" = version."documentId"
  WHERE ${readableBy(audiences)}
)`;

const searchEntries = (
  audiences: readonly CompanyKnowledgeAudience[],
) => Prisma.sql`
  SELECT chunk."id" AS id,
         to_tsvector('english', regexp_replace(
           regexp_replace(document."title", '\\.[[:alnum:]]{2,5}$', ''), '[_-]+', ' ', 'g')) AS title,
         to_tsvector('english', coalesce(chunk."sectionPath"::text, '')) AS heading,
         to_tsvector('english', chunk."text") AS body
  ${ELIGIBLE_CHUNKS}
  WHERE ${eligibleFor(audiences)}
`;

const CANDIDATE_COLUMNS = Prisma.sql`
  chunk."id" AS "chunkId",
  version."documentId" AS "documentId",
  document."title" AS "documentTitle",
  version."id" AS "versionId",
  version."versionNumber" AS "versionNumber",
  chunk."revisionId" AS "revisionId",
  chunk."ordinal" AS "ordinal",
  chunk."sectionPath" AS "sectionPath",
  chunk."text" AS "text",
  chunk."pageStart" AS "pageStart",
  chunk."pageEnd" AS "pageEnd",
  chunk."figureKeys" AS "figureKeys"
`;

@Injectable()
export class CompanyKnowledgeSearchService {
  private readonly logger = new Logger(CompanyKnowledgeSearchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: CompanyKnowledgeEmbeddingProvider,
    private readonly reranker: CompanyKnowledgeRerankProvider,
  ) {}

  async search(
    options: CompanyKnowledgeSearchOptions,
  ): Promise<CompanyKnowledgeSearchResponse> {
    const query = options.query.replace(/\s+/g, ' ').trim();
    const limit = Math.min(
      Math.max(
        Math.trunc(options.limit ?? COMPANY_KNOWLEDGE_SEARCH_DEFAULT_LIMIT),
        1,
      ),
      COMPANY_KNOWLEDGE_SEARCH_MAX_LIMIT,
    );
    if (!query)
      return {
        query,
        mode: 'keyword',
        keywordOnlyReason: null,
        reranked: false,
        results: [],
      };

    const { audiences } = options;
    const ranked = options.hybridWords === 'ranked';
    const [words, semantic] = await Promise.all([
      ranked
        ? this.rankedCandidates(query, audiences)
        : this.exactCandidates(query, audiences),
      this.semanticCandidates(query, audiences),
    ]);
    const keyword =
      ranked || typeof semantic !== 'string'
        ? words
        : await this.rankedCandidates(query, audiences);
    const keywordOnlyReason = typeof semantic === 'string' ? semantic : null;
    const mode = keywordOnlyReason ? 'keyword' : 'hybrid';
    const fused = fuseCompanyKnowledgeSearchResults(
      keyword,
      typeof semantic === 'string' ? [] : semantic,
      Math.max(limit, COMPANY_KNOWLEDGE_SEARCH_RERANK_POOL),
    );
    const relevance = await this.rerank(
      options.rerankQuery?.trim() || query,
      fused,
    );
    return relevance
      ? {
          query,
          mode,
          keywordOnlyReason,
          reranked: true,
          results: applyCompanyKnowledgeRerank(fused, relevance, limit),
        }
      : {
          query,
          mode,
          keywordOnlyReason,
          reranked: false,
          results: fused.slice(0, limit),
        };
  }

  async searchForEveryone(options: {
    query: string;
    vector: readonly number[] | null;
    minSimilarity: number;
    limit: number;
  }): Promise<CompanyKnowledgeSearchResult[]> {
    const query = options.query.replace(/\s+/g, ' ').trim();
    if (!query) return [];
    const [words, nearest] = await Promise.all([
      this.rankedCandidates(query, EVERYONE_AUDIENCES),
      options.vector
        ? this.nearestCandidates(
            options.vector,
            this.embeddings.model,
            EVERYONE_AUDIENCES,
          )
        : [],
    ]);
    return fuseCompanyKnowledgeSearchResults(
      words,
      nearest.filter(({ similarity }) => similarity >= options.minSimilarity),
      options.limit,
    );
  }

  private async rerank(
    query: string,
    results: readonly CompanyKnowledgeSearchResult[],
  ): Promise<number[] | null> {
    if (results.length === 0 || !this.reranker.enabled) return null;
    try {
      return await this.reranker.rerank(
        query,
        results.map((result) => ({
          title: [result.documentTitle, ...result.sectionPath].join(' > '),
          text: result.text,
        })),
      );
    } catch (error) {
      this.logger.warn(
        `Company Knowledge reranking failed; using fused order: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return null;
    }
  }

  private exactCandidates(
    query: string,
    audiences: readonly CompanyKnowledgeAudience[],
  ) {
    return this.prisma.$queryRaw<CompanyKnowledgeSearchCandidate[]>`
      WITH search AS (
        SELECT websearch_to_tsquery('english', ${query}) AS terms
      )
      SELECT ${CANDIDATE_COLUMNS}
      ${ELIGIBLE_CHUNKS}
      CROSS JOIN search
      CROSS JOIN LATERAL (
        SELECT setweight(to_tsvector('english', document."title"), 'A')
            || setweight(to_tsvector('english', coalesce(chunk."sectionPath"::text, '')), 'B')
            || setweight(to_tsvector('english', chunk."text"), 'C') AS document
      ) matched
      WHERE ${eligibleFor(audiences)}
        AND matched.document @@ search.terms
      ORDER BY ts_rank_cd(matched.document, search.terms) DESC, chunk."id" ASC
      LIMIT ${COMPANY_KNOWLEDGE_SEARCH_CANDIDATES}
    `;
  }

  private async rankedCandidates(
    query: string,
    audiences: readonly CompanyKnowledgeAudience[],
  ) {
    const ranked = await this.prisma.$queryRaw<RankedEntry[]>(
      rankByKeywords({
        text: query,
        entries: searchEntries(audiences),
        vocabulary: searchVocabulary(audiences),
        minCoverage: COMPANY_KNOWLEDGE_MIN_COVERAGE,
        limit: COMPANY_KNOWLEDGE_SEARCH_CANDIDATES,
      }),
    );
    if (ranked.length === 0) return [];
    const ids = ranked.map(({ id }) => id);
    const rows = await this.prisma.$queryRaw<CompanyKnowledgeSearchCandidate[]>`
      SELECT ${CANDIDATE_COLUMNS}
      ${ELIGIBLE_CHUNKS}
      WHERE ${eligibleFor(audiences)}
        AND chunk."id" = ANY(${ids}::int[])
    `;
    const byId = new Map(rows.map((row) => [row.chunkId, row]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  private async semanticCandidates(
    query: string,
    audiences: readonly CompanyKnowledgeAudience[],
  ): Promise<SemanticCandidate[] | KeywordOnlyReason> {
    if (!this.embeddings.enabled) return 'NOT_SET_UP';
    let model: string;
    let vector: number[];
    try {
      model = this.embeddings.model;
      vector = await this.embeddings.embedQuery(query);
    } catch (error) {
      this.logger.warn(
        `Company Knowledge query embedding failed; using keyword search only: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return keywordOnlyReasonOf(error);
    }
    return this.nearestCandidates(vector, model, audiences);
  }

  private async nearestCandidates(
    vector: readonly number[],
    model: string,
    audiences: readonly CompanyKnowledgeAudience[],
  ): Promise<SemanticCandidate[]> {
    const literal = vectorLiteral(vector);
    const rows = await this.prisma.$queryRaw<SemanticCandidate[]>`
      SELECT ${CANDIDATE_COLUMNS},
             1 - (embedding."embedding" OPERATOR(public.<=>) ${literal}::public.vector) AS "similarity"
      ${ELIGIBLE_CHUNKS}
      JOIN "CompanyKnowledgeChunkEmbedding" embedding
        ON embedding."chunkId" = chunk."id"
       AND embedding."revisionId" = chunk."revisionId"
       AND embedding."model" = ${model}
      WHERE ${eligibleFor(audiences)}
      ORDER BY embedding."embedding" OPERATOR(public.<=>) ${literal}::public.vector ASC,
               chunk."id" ASC
      LIMIT ${COMPANY_KNOWLEDGE_SEARCH_CANDIDATES}
    `;
    return rows.map((row) => ({ ...row, similarity: Number(row.similarity) }));
  }
}
