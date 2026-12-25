import { LimitsService } from '../limits/limits.service';
import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { HelpArticleStatus, Prisma } from '../../generated/prisma/client';
import {
  rankByKeywords,
  type RankedEntry,
} from '../common/search/keyword-ranking';
import {
  keywordOnlyReasonOf,
  type KeywordOnlyReason,
} from '../company-knowledge/company-knowledge-search.service';
import { PrismaService } from '../prisma/prisma.service';
import { CompanyKnowledgeEmbeddingProvider } from '../company-knowledge/company-knowledge-embedding.provider';
import { SystemSettingsService } from '../settings/system-settings.service';
import { runtimeSettings } from '../settings/runtime-settings';

/** Shorter text is too vague to suggest anything (and to spend an AI call on). */
export const HELP_SUGGESTION_MIN_CHARS = 20;
export const HELP_SUGGESTION_LIMIT = 5;
const CANDIDATES = 20;
const RRF_K = 60;
const MAX_TEXT = 2000;
export const HELP_PICKER_LIMIT = 8;
const HELP_MIN_COVERAGE = 0.3;
const ANSWER_COVERAGE = 0.6;
const COUNTED_WORDS = 6;

export type HelpSearchScope = {
  published: boolean;
  status?: HelpArticleStatus;
  categoryId?: number;
};

const searchedArticles = ({ published, status, categoryId }: HelpSearchScope) =>
  Prisma.sql`
    "HelpArticle" article
    JOIN "HelpArticleVersion" version ON version."id" = ${
      published
        ? Prisma.sql`article."publishedVersionId"`
        : Prisma.sql`article."currentVersionId"`
    }
    WHERE ${
      published
        ? Prisma.sql`article."status" <> 'ARCHIVED'`
        : status
          ? Prisma.sql`article."status" = ${status}::"HelpArticleStatus"`
          : Prisma.sql`true`
    }
    AND ${
      categoryId
        ? Prisma.sql`article."categoryId" = ${categoryId}`
        : Prisma.sql`true`
    }
  `;

const searchEntries = (scope: HelpSearchScope) => Prisma.sql`
  SELECT article."id" AS id,
         to_tsvector('english', version."title") AS title,
         ''::tsvector AS heading,
         to_tsvector('english', version."body") AS body
  FROM ${searchedArticles(scope)}
`;

const searchVocabulary = (scope: HelpSearchScope) =>
  scope.published
    ? Prisma.sql`"HelpVocabularyWord"`
    : Prisma.sql`(
        WITH known AS MATERIALIZED (
          SELECT DISTINCT part.lexeme AS word
          FROM (SELECT version."title", version."body"
                FROM ${searchedArticles(scope)}) searched
          CROSS JOIN LATERAL unnest(
            to_tsvector('simple', searched."title" || ' ' || searched."body")
          ) part
        )
        SELECT word FROM known
      )`;

const PUBLISHED_ARTICLES: HelpSearchScope = { published: true };

/** New (uncached) search texts one person may embed per hour. */
export const helpSearchUserHourlyLimit = () =>
  runtimeSettings().helpSearchHourlyLimit;
/** New search texts embedded per day across everyone; then keyword only. */
export const helpSearchDailyLimit = () =>
  runtimeSettings().helpSearchDailyLimit;
/** Meaning-based matches below this similarity are ignored. */
export const helpSearchMinSimilarity = () => {
  const value = Number(process.env.HELP_SEARCH_MIN_SIMILARITY);
  return value > 0 && value < 1 ? value : 0.55;
};

/** Same text, same fingerprint: case, spacing and Unicode forms don't matter. */
export function normalizeSearchText(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXT);
}
export function searchFingerprint(model: string, normalized: string) {
  return createHash('sha256').update(`${model}\n${normalized}`).digest('hex');
}

type Candidate = { id: number; title: string; body: string };
export type HelpSuggestion = {
  id: number;
  title: string;
  excerpt: string;
  /** How it matched; both means it shared words and meaning. */
  matchedBy: 'keyword' | 'meaning' | 'both';
};
export type HelpKeywordOnlyReason = KeywordOnlyReason | 'TURNED_OFF';
export type HelpSuggestions = {
  mode: 'HYBRID' | 'KEYWORD';
  keywordOnlyReason: HelpKeywordOnlyReason | null;
  articles: HelpSuggestion[];
};

/** Merge two rankings: reciprocal rank fusion, so items found both ways rise. */
export function fuseHelpResults(
  keyword: readonly Candidate[],
  semantic: readonly Candidate[],
  limit = HELP_SUGGESTION_LIMIT,
): HelpSuggestion[] {
  const merged = new Map<
    number,
    { candidate: Candidate; score: number; k: boolean; s: boolean }
  >();
  const add = (list: readonly Candidate[], kind: 'k' | 's') =>
    list.forEach((candidate, index) => {
      const entry = merged.get(candidate.id) ?? {
        candidate,
        score: 0,
        k: false,
        s: false,
      };
      entry.score += 1 / (RRF_K + index + 1);
      entry[kind] = true;
      merged.set(candidate.id, entry);
    });
  add(keyword, 'k');
  add(semantic, 's');
  return [...merged.values()]
    .sort((a, b) => b.score - a.score || b.candidate.id - a.candidate.id)
    .slice(0, limit)
    .map(({ candidate, k, s }) => ({
      id: candidate.id,
      title: candidate.title,
      excerpt: excerpt(candidate.body),
      matchedBy: k && s ? 'both' : k ? 'keyword' : 'meaning',
    }));
}

function titlesFirst(
  titles: readonly { id: number }[],
  ranked: readonly RankedEntry[],
) {
  const inTitle = new Set(titles.map(({ id }) => id));
  const rankedIds = new Set(ranked.map(({ id }) => id));
  const others = ranked.filter(({ id }) => !inTitle.has(id));
  return [
    ...ranked.filter(({ id }) => inTitle.has(id)),
    ...titles.filter(({ id }) => !rankedIds.has(id)),
    ...others.filter(({ titleMatches }) => titleMatches > 0),
    ...others.filter(({ titleMatches }) => titleMatches === 0),
  ].map(({ id }) => id);
}

export function excerpt(body: string) {
  const text = body
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/gm, '')
    .replace(/\|/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_](\S(?:.*?\S)?)[*_](?=[\s).,!?]|$)/gm, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 160 ? `${text.slice(0, 157).trimEnd()}...` : text;
}

@Injectable()
export class HelpSearchLimiter {
  constructor(private readonly limits: LimitsService) {}

  async tryUse(userId: number) {
    const { waitsMs } = await this.limits.take([
      {
        key: this.limits.key('help-search', userId),
        limit: helpSearchUserHourlyLimit(),
        windowMs: 60 * 60 * 1000,
      },
    ]);
    return waitsMs[0] === 0;
  }
}

@Injectable()
export class HelpSearchService {
  private readonly logger = new Logger(HelpSearchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly embeddings: CompanyKnowledgeEmbeddingProvider,
    private readonly limiter: HelpSearchLimiter,
  ) {}

  /**
   * Published articles that may answer what the person is typing.
   * Hybrid mode adds meaning-based matches when an embedding of the text is
   * cached or can be made within limits; otherwise it quietly uses keywords.
   */
  async suggest(userId: number, text: string): Promise<HelpSuggestions> {
    const normalized = normalizeSearchText(text);
    if (normalized.length < HELP_SUGGESTION_MIN_CHARS)
      return { mode: 'KEYWORD', keywordOnlyReason: null, articles: [] };
    const { helpSearchMode } = await this.settings.get();
    const [keyword, semantic] = await Promise.all([
      this.keywordCandidates(normalized),
      helpSearchMode === 'HYBRID'
        ? this.semanticCandidates(userId, normalized)
        : Promise.resolve('TURNED_OFF' as const),
    ]);
    if (typeof semantic === 'string')
      return {
        mode: 'KEYWORD',
        keywordOnlyReason: semantic,
        articles: fuseHelpResults(keyword, []),
      };
    return {
      mode: 'HYBRID',
      keywordOnlyReason: null,
      articles: fuseHelpResults(keyword, semantic),
    };
  }

  /**
   * Published articles for the agents' AI suggestions on a ticket. With
   * meaning-based search available only meaning matches count, since a long
   * ticket shares some word with almost every article; otherwise the best
   * keyword matches. Uses the same per-person and daily limits.
   */
  async articlesForTicket(
    userId: number,
    text: string,
    limit: number,
  ): Promise<{ id: number; title: string; body: string }[]> {
    const normalized = normalizeSearchText(text);
    if (normalized.length < HELP_SUGGESTION_MIN_CHARS) return [];
    const { helpSearchMode } = await this.settings.get();
    const [keyword, semantic] = await Promise.all([
      this.keywordCandidates(normalized),
      helpSearchMode === 'HYBRID'
        ? this.semanticCandidates(userId, normalized)
        : Promise.resolve('TURNED_OFF' as const),
    ]);
    const meaning = typeof semantic === 'string' ? null : semantic;
    const bodies = new Map(
      [...keyword, ...(meaning ?? [])].map((c) => [c.id, c]),
    );
    return fuseHelpResults(keyword, meaning ?? [], CANDIDATES)
      .filter((match) => !meaning || match.matchedBy !== 'keyword')
      .slice(0, limit)
      .map((match) => bodies.get(match.id)!);
  }

  async pick(text: string): Promise<{ id: number; title: string }[]> {
    const normalized = normalizeSearchText(text);
    const words = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
    if (!words.length) return [];
    const [titles, ranked] = await Promise.all([
      this.titleMatches(words, PUBLISHED_ARTICLES, HELP_PICKER_LIMIT),
      this.rank(normalized),
    ]);
    const relevant = ranked.filter(
      ({ titleMatches, occurrences }) =>
        titleMatches > 0 || words.length > 1 || occurrences > 1,
    );
    const ids = titlesFirst(titles, relevant).slice(0, HELP_PICKER_LIMIT);
    return (await this.published(ids)).map(({ id, title }) => ({ id, title }));
  }

  async answeredSince(
    questions: readonly { id: number; text: string; since: Date }[],
  ) {
    const answers = new Map<number, { id: number; title: string }>();
    if (!questions.length) return answers;
    const rows = await this.prisma.$queryRaw<
      {
        questionId: number;
        words: number;
        id: number;
        title: string;
        coverage: number;
      }[]
    >`
      WITH published AS MATERIALIZED (${searchEntries(PUBLISHED_ARTICLES)}),
      asked AS MATERIALIZED (
        SELECT * FROM unnest(
          ${questions.map(({ id }) => id)}::int[],
          ${questions.map(({ text }) => normalizeSearchText(text))}::text[],
          ${questions.map(({ since }) => since)}::timestamp[]
        ) AS asked("id", "text", "since")
        WHERE "since" < (SELECT max("publishedAt") FROM "HelpArticle")
      )
      SELECT asked."id" AS "questionId",
             length(to_tsvector('english', asked."text"))::int AS "words",
             article."id", version."title", ranked."coverage"
      FROM asked
      CROSS JOIN LATERAL (${rankByKeywords({
        text: Prisma.sql`asked."text"`,
        entries: Prisma.sql`SELECT * FROM published`,
        vocabulary: searchVocabulary(PUBLISHED_ARTICLES),
        minCoverage: HELP_MIN_COVERAGE,
      })}) ranked
      JOIN "HelpArticle" article ON article."id" = ranked."id"
      JOIN "HelpArticleVersion" version ON version."id" = article."publishedVersionId"
      WHERE ranked."titleMatches" > 0 AND article."publishedAt" > asked."since"
      ORDER BY asked."id", ranked."score" DESC, ranked."id"`;
    for (const { questionId, words, id, title, coverage } of rows)
      if (
        words &&
        !answers.has(questionId) &&
        coverage >= ANSWER_COVERAGE * Math.max(1, words / COUNTED_WORDS)
      )
        answers.set(questionId, { id, title });
    return answers;
  }

  async find(text: string, scope: HelpSearchScope): Promise<number[]> {
    const normalized = normalizeSearchText(text);
    const words = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
    const typed = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
    const [titles, ranked, asTyped] = await Promise.all([
      words.length ? this.titleMatches(words, scope) : [],
      words.length ? this.rank(normalized, scope, null) : [],
      this.prisma.$queryRaw<{ id: number }[]>`
        SELECT article."id"
        FROM ${searchedArticles(scope)}
          AND (version."title" ILIKE ${typed} OR version."body" ILIKE ${typed})
        ORDER BY version."title" ILIKE ${typed} DESC, article."id" DESC
      `,
    ]);
    return [
      ...new Set([
        ...titlesFirst(titles, ranked),
        ...asTyped.map(({ id }) => id),
      ]),
    ];
  }

  private titleMatches(
    words: readonly string[],
    scope: HelpSearchScope,
    limit?: number,
  ) {
    return this.prisma.$queryRaw<{ id: number }[]>`
      SELECT article."id"
      FROM ${searchedArticles(scope)}
        AND version."title" ~* ALL(${words.map((word) => `\\m${word}`)}::text[])
      ORDER BY version."title", article."id"
      ${limit === undefined ? Prisma.empty : Prisma.sql`LIMIT ${limit}`}
    `;
  }

  private rank(
    text: string,
    scope = PUBLISHED_ARTICLES,
    limit: number | null = CANDIDATES,
  ) {
    return this.prisma.$queryRaw<RankedEntry[]>(
      rankByKeywords({
        text,
        entries: searchEntries(scope),
        vocabulary: searchVocabulary(scope),
        minCoverage: HELP_MIN_COVERAGE,
        limit: limit ?? undefined,
      }),
    );
  }

  private async published(ids: readonly number[]) {
    if (!ids.length) return [];
    const rows = await this.prisma.$queryRaw<Candidate[]>`
      SELECT article."id", version."title", version."body"
      FROM "HelpArticle" article
      JOIN "HelpArticleVersion" version ON version."id" = article."publishedVersionId"
      WHERE article."status" <> 'ARCHIVED'
        AND article."id" = ANY(${ids}::int[])
    `;
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  private async keywordCandidates(text: string) {
    return this.published((await this.rank(text)).map(({ id }) => id));
  }

  private async semanticCandidates(
    userId: number,
    text: string,
  ): Promise<Candidate[] | KeywordOnlyReason> {
    const query = await this.queryEmbedding(userId, text);
    if ('reason' in query) return query.reason;
    const { key } = query;
    const rows = await this.prisma.$queryRaw<
      (Candidate & { similarity: number })[]
    >`
      SELECT article."id", version."title", version."body",
             1 - (embedding."embedding" OPERATOR(public.<=>) query."embedding") AS "similarity"
      FROM "HelpQueryEmbedding" query
      JOIN "HelpArticleEmbedding" embedding ON embedding."model" = query."model"
      JOIN "HelpArticle" article
        ON article."id" = embedding."articleId"
       AND article."publishedVersionId" = embedding."versionId"
      JOIN "HelpArticleVersion" version ON version."id" = article."publishedVersionId"
      WHERE query."fingerprint" = ${key}
        AND article."status" <> 'ARCHIVED'
      ORDER BY embedding."embedding" OPERATOR(public.<=>) query."embedding" ASC, article."id" DESC
      LIMIT ${CANDIDATES}
    `;
    const min = helpSearchMinSimilarity();
    return rows
      .filter((row) => Number(row.similarity) >= min)
      .map(({ id, title, body }) => ({ id, title, body }));
  }

  async cachedVector(text: string): Promise<number[] | null> {
    if (!this.embeddings.enabled) return null;
    const model = this.embeddings.model;
    const key = searchFingerprint(model, normalizeSearchText(text));
    const [row] = await this.prisma.$queryRaw<{ embedding: string }[]>`
      SELECT "embedding"::text AS "embedding" FROM "HelpQueryEmbedding"
      WHERE "fingerprint" = ${key} AND "model" = ${model}
    `;
    return row ? (JSON.parse(row.embedding) as number[]) : null;
  }

  /**
   * The fingerprint of a stored embedding for this text: reused from the
   * cache when possible, otherwise made with one Gemini call if the person's
   * hourly limit and the daily cap allow, or why it must be keywords only.
   */
  private async queryEmbedding(
    userId: number,
    text: string,
  ): Promise<{ key: string } | { reason: KeywordOnlyReason }> {
    if (!this.embeddings.enabled) return { reason: 'NOT_SET_UP' };
    const model = this.embeddings.model;
    const key = searchFingerprint(model, text);
    const touched = await this.prisma.$executeRaw`
      UPDATE "HelpQueryEmbedding" SET "lastUsedAt" = now()
      WHERE "fingerprint" = ${key} AND "model" = ${model}
    `;
    if (touched) return { key };
    if (!(await this.limiter.tryUse(userId)))
      return { reason: 'LIMIT_REACHED' };
    const [{ today }] = await this.prisma.$queryRaw<{ today: number }[]>`
      SELECT count(*)::int AS "today" FROM "HelpQueryEmbedding"
      WHERE "createdAt" >= date_trunc('day', now() AT TIME ZONE 'UTC')
    `;
    if (today >= helpSearchDailyLimit()) return { reason: 'LIMIT_REACHED' };
    let vector: number[];
    try {
      vector = await this.embeddings.embedQuery(text);
    } catch (error) {
      this.logger.warn(
        `Help search embedding failed; using keyword search: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { reason: keywordOnlyReasonOf(error) };
    }
    const literal = `[${vector.join(',')}]`;
    await this.prisma.$executeRaw`
      INSERT INTO "HelpQueryEmbedding" ("fingerprint", "model", "embedding")
      VALUES (${key}, ${model}, ${literal}::public.vector)
      ON CONFLICT ("fingerprint") DO UPDATE SET "lastUsedAt" = now()
    `;
    return { key };
  }
}
