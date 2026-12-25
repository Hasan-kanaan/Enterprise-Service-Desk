import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { startJob } from '../common/job-timer';
import { pgClient } from '../backup/pg-tools';
import { PrismaService } from '../prisma/prisma.service';
import { CompanyKnowledgeEmbeddingProvider } from '../company-knowledge/company-knowledge-embedding.provider';
import { trackWorkerRun } from '../observability/worker-runs';

export const HELP_EMBEDDING_INTERVAL_MS = 30 * 1000;
const BATCH = 20;
const LOCK_SQL = `SELECT pg_try_advisory_lock(hashtext('service-desk.help-embeddings')) AS locked`;
/** Cached search-text embeddings unused this long are deleted. */
export const HELP_QUERY_CACHE_DAYS = 30;

type Pending = { id: number; versionId: number; title: string; body: string };

/**
 * Embeds each article's published version once (publishing a new version
 * clears the old embedding) and prunes unused cached search embeddings.
 */
@Injectable()
export class HelpEmbeddingWorker
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(HelpEmbeddingWorker.name);
  private stop?: () => void;
  private running?: Promise<void>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: CompanyKnowledgeEmbeddingProvider,
  ) {}

  onApplicationBootstrap() {
    if (!this.embeddings.enabled) {
      this.logger.log(
        'GEMINI_API_KEY is not set; help search uses keywords only',
      );
      return;
    }
    this.stop = startJob(() => this.trigger(), HELP_EMBEDDING_INTERVAL_MS);
  }

  async onModuleDestroy() {
    this.stop?.();
    await this.running;
  }

  trigger() {
    this.running ??= trackWorkerRun('helpEmbeddings', () => this.runOnce())
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.warn(
          `Help article embedding failed; will retry: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  /** One pass; returns how many articles were embedded. */
  async runOnce() {
    await this.prisma.$executeRaw`
      DELETE FROM "HelpQueryEmbedding"
      WHERE "lastUsedAt" < now() - make_interval(days => ${HELP_QUERY_CACHE_DAYS})
    `;
    if (!this.embeddings.enabled) return 0;
    if (!(await this.pending()).length) return 0;
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    const client = pgClient(url);
    await client.connect();
    try {
      const lock = await client.query<{ locked: boolean }>(LOCK_SQL);
      return lock.rows[0]?.locked ? await this.embedPending() : 0;
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  private pending() {
    const model = this.embeddings.model;
    return this.prisma.$queryRaw<Pending[]>`
      SELECT article."id", article."publishedVersionId" AS "versionId",
             version."title", version."body"
      FROM "HelpArticle" article
      JOIN "HelpArticleVersion" version ON version."id" = article."publishedVersionId"
      LEFT JOIN "HelpArticleEmbedding" embedding ON embedding."articleId" = article."id"
      WHERE article."status" <> 'ARCHIVED'
        AND (embedding."articleId" IS NULL
             OR embedding."versionId" <> article."publishedVersionId"
             OR embedding."model" <> ${model})
      ORDER BY article."id"
      LIMIT ${BATCH}
    `;
  }

  private async embedPending() {
    const pending = await this.pending();
    if (!pending.length) return 0;
    const model = this.embeddings.model;
    const vectors = await this.embeddings.embedDocuments(
      pending.map(({ title, body }) => ({ title, text: body })),
    );
    let stored = 0;
    for (const [index, article] of pending.entries()) {
      const literal = `[${vectors[index].join(',')}]`;
      try {
        // If the article changed meanwhile, the next pass sees the mismatch.
        await this.prisma.$executeRaw`
          INSERT INTO "HelpArticleEmbedding" ("articleId", "versionId", "model", "embedding")
          VALUES (${article.id}, ${article.versionId}, ${model}, ${literal}::public.vector)
          ON CONFLICT ("articleId") DO UPDATE
          SET "versionId" = EXCLUDED."versionId", "model" = EXCLUDED."model",
              "embedding" = EXCLUDED."embedding", "createdAt" = now()
        `;
        stored++;
      } catch {
        // Deleted since we read it.
      }
    }
    return stored;
  }
}
