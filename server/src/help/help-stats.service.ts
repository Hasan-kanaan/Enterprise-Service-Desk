import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { businessDayOf, businessDays } from '../common/business-days';
import { runtimeSettings } from '../settings/runtime-settings';
import { startJob } from '../common/job-timer';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';

export type OpenSource = 'suggestion' | 'other';
const FOLD_DAYS = 60;
export const HELP_STATS_FOLD_INTERVAL_MS = 10 * 60 * 1000;

type Actor = { id: number; role: UserRole };
/** Self-service counts: support staff reading articles are not counted. */
const counted = (user: Actor) =>
  user.role !== UserRole.AGENT && user.role !== UserRole.MANAGER;

/**
 * Self-service numbers for help articles, kept small: opens are daily
 * counters per article, and a "solved" click is a single row that lives 24
 * hours before it is folded into the counter (or dropped, if that person
 * submitted a ticket anyway).
 */
@Injectable()
export class HelpStatsService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(HelpStatsService.name);
  private stop?: () => void;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap() {
    this.stop = startJob(
      () =>
        this.fold().catch((error: unknown) =>
          this.logger.warn(
            `Could not count solved clicks: ${error instanceof Error ? error.message : 'unknown error'}`,
          ),
        ),
      HELP_STATS_FOLD_INTERVAL_MS,
    );
  }

  onModuleDestroy() {
    this.stop?.();
  }

  async recordOpen(user: Actor, articleId: number, source: OpenSource) {
    await this.requireLive(articleId);
    if (!counted(user)) return;
    const suggestion = source === 'suggestion' ? 1 : 0;
    await this.prisma.$executeRaw`
      INSERT INTO "HelpArticleDailyStats" ("articleId", "day", "suggestionOpens", "otherOpens")
      VALUES (${articleId}, ${businessDayOf(new Date(), runtimeSettings().businessTimezone)}::date, ${suggestion}, ${1 - suggestion})
      ON CONFLICT ("articleId", "day") DO UPDATE SET
        "suggestionOpens" = "HelpArticleDailyStats"."suggestionOpens" + EXCLUDED."suggestionOpens",
        "otherOpens" = "HelpArticleDailyStats"."otherOpens" + EXCLUDED."otherOpens"
    `;
  }

  /** "This solved my problem": counted after 24 hours with no ticket from them. */
  async recordSolved(user: Actor, articleId: number) {
    await this.requireLive(articleId);
    if (!counted(user)) return;
    await this.prisma.$executeRaw`
      INSERT INTO "HelpSolvedClick" ("articleId", "userId")
      VALUES (${articleId}, ${user.id})
      ON CONFLICT ("articleId", "userId") DO UPDATE SET "createdAt" = now()
    `;
  }

  /**
   * Turns clicks older than 24 hours into "solved" counts on the day they
   * happened, skipping people who created a ticket within those 24 hours,
   * and deletes them. Returns how many counted.
   */
  async fold(now = new Date()) {
    const { labels, starts } = businessDays(
      new Date(now.getTime() - FOLD_DAYS * 24 * 60 * 60 * 1000),
      now,
      runtimeSettings().businessTimezone,
    );
    const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const [row] = await this.prisma.$queryRaw<{ counted: number }[]>`
      WITH due AS (
        DELETE FROM "HelpSolvedClick"
        WHERE "createdAt" <= ${cutoff}
        RETURNING "articleId", "userId", "createdAt"
      ), kept AS (
        SELECT due."articleId",
          (${labels}::text[])[greatest(1, width_bucket(due."createdAt"::timestamp, ${starts}::timestamp[]))]::date AS "day", count(*)::int AS "solved"
        FROM due
        WHERE NOT EXISTS (
          SELECT 1 FROM "Ticket" ticket
          WHERE ticket."requesterId" = due."userId"
            AND ticket."createdAt" >= due."createdAt"
            AND ticket."createdAt" < due."createdAt" + interval '24 hours'
        )
        GROUP BY 1, 2
      ), saved AS (
        INSERT INTO "HelpArticleDailyStats" ("articleId", "day", "solved")
        SELECT "articleId", "day", "solved" FROM kept
        ON CONFLICT ("articleId", "day") DO UPDATE SET
          "solved" = "HelpArticleDailyStats"."solved" + EXCLUDED."solved"
        RETURNING 1
      )
      SELECT coalesce((SELECT sum("solved") FROM kept), 0)::int AS "counted"
    `;
    return row.counted;
  }

  private async requireLive(articleId: number) {
    const article = await this.prisma.helpArticle.findFirst({
      where: {
        id: articleId,
        publishedVersionId: { not: null },
        status: { not: 'ARCHIVED' },
      },
      select: { id: true },
    });
    if (!article) throw new NotFoundException('Article not found');
  }
}
