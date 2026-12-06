import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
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
/** How close a typed word must be to an article word to count as a typo of it. */
const TYPO_SIMILARITY = 0.45;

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
export type HelpSuggestions = {
  mode: 'HYBRID' | 'KEYWORD';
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

function excerpt(body: string) {
  const text = body
    .replace(/^\s*(?:[-*]|\d+[.)])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 160 ? `${text.slice(0, 157).trimEnd()}...` : text;
}

/** Sliding one-hour window of new embeddings per person, kept in memory. */
@Injectable()
export class HelpSearchLimiter {
  private readonly uses = new Map<number, number[]>();
  tryUse(userId: number, now = Date.now()) {
    const recent = (this.uses.get(userId) ?? []).filter(
      (at) => now - at < 60 * 60 * 1000,
    );
    if (recent.length >= helpSearchUserHourlyLimit()) {
      this.uses.set(userId, recent);
      return false;
    }
    recent.push(now);
    this.uses.set(userId, recent);
    return true;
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
      return { mode: 'KEYWORD', articles: [] };
    const { helpSearchMode } = await this.settings.get();
    const [keyword, semantic] = await Promise.all([
      this.keywordCandidates(normalized),
      helpSearchMode === 'HYBRID'
        ? this.semanticCandidates(userId, normalized)
        : Promise.resolve(null),
    ]);
    return {
      mode: semantic ? 'HYBRID' : 'KEYWORD',
      articles: fuseHelpResults(keyword, semantic ?? []),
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
        : Promise.resolve(null),
    ]);
    const bodies = new Map(
      [...keyword, ...(semantic ?? [])].map((c) => [c.id, c]),
    );
    return fuseHelpResults(keyword, semantic ?? [], CANDIDATES)
      .filter((match) => !semantic || match.matchedBy !== 'keyword')
      .slice(0, limit)
      .map((match) => bodies.get(match.id)!);
  }

  /**
   * Any of the words, ranked by how many match and where: a title match
   * (weight A) counts 2.5 times a body match (weight B). Typo tolerance: a
   * typed word of 4+ letters also searches for the closest word that appears
   * in published articles (trigram similarity), so "pasword" finds "password".
   */
  private keywordCandidates(text: string) {
    return this.prisma.$queryRaw<Candidate[]>`
      WITH vocabulary AS (
        SELECT word FROM ts_stat($$
          SELECT to_tsvector('simple', version."title" || ' ' || version."body")
          FROM "HelpArticle" article
          JOIN "HelpArticleVersion" version ON version."id" = article."publishedVersionId"
          WHERE article."status" <> 'ARCHIVED'
        $$)
      ),
      typed AS (
        SELECT DISTINCT term
        FROM unnest(regexp_split_to_array(${text}, '[^[:alnum:]]+')) AS term
        WHERE length(term) >= 4
        LIMIT 40
      ),
      corrected AS (
        SELECT DISTINCT ON (typed.term) vocabulary.word
        FROM typed
        JOIN vocabulary
          ON public.similarity(vocabulary.word, typed.term) >= ${TYPO_SIMILARITY}
        ORDER BY typed.term, public.similarity(vocabulary.word, typed.term) DESC
      ),
      search AS (
        SELECT replace(
          plainto_tsquery(
            'english',
            ${text} || ' ' || coalesce((SELECT string_agg(word, ' ') FROM corrected), '')
          )::text, ' & ', ' | ')::tsquery AS terms
      )
      SELECT article."id", version."title", version."body"
      FROM "HelpArticle" article
      JOIN "HelpArticleVersion" version ON version."id" = article."publishedVersionId"
      CROSS JOIN search
      CROSS JOIN LATERAL (
        SELECT setweight(to_tsvector('english', version."title"), 'A')
            || setweight(to_tsvector('english', version."body"), 'B') AS document
      ) matched
      WHERE article."status" <> 'ARCHIVED'
        AND matched.document @@ search.terms
      ORDER BY ts_rank_cd(matched.document, search.terms) DESC, article."id" DESC
      LIMIT ${CANDIDATES}
    `;
  }

  private async semanticCandidates(userId: number, text: string) {
    const key = await this.queryEmbedding(userId, text);
    if (!key) return null;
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

  /**
   * The fingerprint of a stored embedding for this text: reused from the
   * cache when possible, otherwise made with one Gemini call if the person's
   * hourly limit and the daily cap allow. Null means keyword search only.
   */
  private async queryEmbedding(userId: number, text: string) {
    if (!this.embeddings.enabled) return null;
    const model = this.embeddings.model;
    const key = searchFingerprint(model, text);
    const touched = await this.prisma.$executeRaw`
      UPDATE "HelpQueryEmbedding" SET "lastUsedAt" = now()
      WHERE "fingerprint" = ${key} AND "model" = ${model}
    `;
    if (touched) return key;
    if (!this.limiter.tryUse(userId)) return null;
    const [{ today }] = await this.prisma.$queryRaw<{ today: number }[]>`
      SELECT count(*)::int AS "today" FROM "HelpQueryEmbedding"
      WHERE "createdAt" >= date_trunc('day', now())
    `;
    if (today >= helpSearchDailyLimit()) return null;
    let vector: number[];
    try {
      vector = await this.embeddings.embedQuery(text);
    } catch (error) {
      this.logger.warn(
        `Help search embedding failed; using keyword search: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return null;
    }
    const literal = `[${vector.join(',')}]`;
    await this.prisma.$executeRaw`
      INSERT INTO "HelpQueryEmbedding" ("fingerprint", "model", "embedding")
      VALUES (${key}, ${model}, ${literal}::public.vector)
      ON CONFLICT ("fingerprint") DO UPDATE SET "lastUsedAt" = now()
    `;
    return key;
  }
}
