import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { paged, pageWindow } from '../common/pagination';
import { rankByKeywords } from '../common/search/keyword-ranking';
import { PrismaService } from '../prisma/prisma.service';
import { ListMissingArticlesQuery, periodStart } from './missing-articles.dto';
import { HelpSearchService, normalizeSearchText } from './help-search.service';

type Db = Prisma.TransactionClient;
type Known = { id: number; question: string };

const PHRASE_CHARS = 300;
const PHRASE_MIN_CHARS = 3;
const SAME_QUESTION = 0.7;
const MIN_COVERAGE = 0.3;
const CLOSEST = 5;
const NEW_PHRASE = 0;

const VISIBLE = Prisma.sql`
  "MissingArticleQuestion" question
  JOIN "MissingArticle" missing ON missing."id" = question."missingArticleId"
  JOIN "AssistantMessage" message ON message."id" = question."messageId"
  JOIN "AssistantConversation" chat ON chat."id" = message."conversationId"
  WHERE chat."deletedAt" IS NULL`;

export const lockMissingArticles = (db: Db) =>
  db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('service-desk.missing-articles'))`;

export async function removeEmptyMissingArticles(db: Db) {
  await lockMissingArticles(db);
  await db.missingArticle.deleteMany({ where: { questions: { none: {} } } });
}

@Injectable()
export class MissingArticlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly search: HelpSearchService,
  ) {}

  async list(query: ListMissingArticlesQuery) {
    const window = pageWindow(query);
    const from = periodStart(query.days);
    const [{ total }] = await this.prisma.$queryRaw<{ total: number }[]>`
      SELECT count(DISTINCT missing."id")::int AS "total"
      FROM ${VISIBLE} AND missing."dismissedAt" IS NULL
        AND question."askedAt" >= ${from}`;
    const rows = await this.prisma.$queryRaw<
      (Known & { people: number; lastAskedAt: Date })[]
    >`
      SELECT missing."id",
             (array_agg(question."phrase" ORDER BY question."askedAt", question."messageId"))[1] AS "question",
             count(DISTINCT chat."userId") FILTER (WHERE question."askedAt" >= ${from})::int AS "people",
             max(question."askedAt") AS "lastAskedAt"
      FROM ${VISIBLE} AND missing."dismissedAt" IS NULL
      GROUP BY missing."id"
      HAVING max(question."askedAt") >= ${from}
      ORDER BY "people" DESC, "lastAskedAt" DESC, missing."id" DESC
      LIMIT ${window.take} OFFSET ${window.skip}`;
    const answers = await this.search.answeredSince(
      rows.map(({ id, question, lastAskedAt }) => ({
        id,
        text: question,
        since: lastAskedAt,
      })),
    );
    const items = rows.map((row) => ({
      ...row,
      answeredBy: answers.get(row.id) ?? null,
    }));
    return paged(items, total, window);
  }

  async setDismissed(id: number, dismissed: boolean) {
    const { count } = await this.prisma.missingArticle.updateMany({
      where: { id },
      data: { dismissedAt: dismissed ? new Date() : null },
    });
    if (!count) throw new NotFoundException('Question not found');
  }

  async record(db: Db, messageId: string, phrase: string, askedAt: Date) {
    const kept = phrase
      .normalize('NFKC')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, PHRASE_CHARS);
    if (kept.length < PHRASE_MIN_CHARS) return;
    await lockMissingArticles(db);
    const missingArticleId =
      (await this.sameQuestion(db, kept)) ??
      (await db.missingArticle.create({ data: {}, select: { id: true } })).id;
    await db.missingArticleQuestion.createMany({
      data: { messageId, missingArticleId, phrase: kept, askedAt },
      skipDuplicates: true,
    });
  }

  async forget(db: Db, messageId: string) {
    await db.missingArticleQuestion.deleteMany({ where: { messageId } });
  }

  private async sameQuestion(db: Db, phrase: string) {
    const known = await db.$queryRaw<Known[]>`
      SELECT DISTINCT ON (missing."id") missing."id", question."phrase" AS "question"
      FROM ${VISIBLE}
      ORDER BY missing."id", question."askedAt", question."messageId"`;
    if (!known.length) return null;
    const typed = normalizeSearchText(phrase);
    const exact = known.find(
      ({ question }) => normalizeSearchText(question) === typed,
    );
    if (exact) return exact.id;
    const library = [{ id: NEW_PHRASE, question: phrase }, ...known];
    const covered = await this.coverage(db, phrase, NEW_PHRASE, library);
    const closest = [...covered]
      .filter(([id, share]) => id !== NEW_PHRASE && share >= SAME_QUESTION)
      .slice(0, CLOSEST);
    for (const [id] of closest) {
      const { question } = known.find((item) => item.id === id)!;
      const back = await this.coverage(db, question, id, library);
      if ((back.get(NEW_PHRASE) ?? 0) >= SAME_QUESTION) return id;
    }
    return null;
  }

  private async coverage(db: Db, text: string, self: number, library: Known[]) {
    const rows = await db.$queryRaw<{ id: number; coverage: number }[]>(
      rankByKeywords({
        text,
        entries: Prisma.sql`
          SELECT entry.id, ''::tsvector AS title, ''::tsvector AS heading,
                 to_tsvector('english', entry.phrase) AS body
          FROM unnest(${library.map(({ id }) => id)}::int[],
                      ${library.map(({ question }) => question)}::text[])
            AS entry(id, phrase)`,
        vocabulary: Prisma.sql`(SELECT ''::text AS word WHERE false)`,
        minCoverage: MIN_COVERAGE,
      }),
    );
    const whole = rows.find(({ id }) => id === self)?.coverage ?? 0;
    return new Map(
      rows.map(({ id, coverage }) => [id, whole ? coverage / whole : 0]),
    );
  }
}
