import { LimitsService } from '../limits/limits.service';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { startJob } from '../common/job-timer';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { runtimeSettings } from '../settings/runtime-settings';
import { zonedParts, zonedTime } from '../tickets/sla';
import { trackWorkerRun } from '../observability/worker-runs';
import {
  CompanyKnowledgeEmbeddingError,
  CompanyKnowledgeEmbeddingProvider,
} from './company-knowledge-embedding.provider';
import { CompanyKnowledgeStatusGateway } from './company-knowledge-status.gateway';

export const COMPANY_KNOWLEDGE_EMBEDDING_POLL_INTERVAL_MS = 5_000;
export const COMPANY_KNOWLEDGE_EMBEDDING_LEASE_MS = 5 * 60_000;
export const COMPANY_KNOWLEDGE_EMBEDDING_MAX_ATTEMPTS = 5;
export const COMPANY_KNOWLEDGE_EMBEDDING_LIMITS =
  'COMPANY_KNOWLEDGE_EMBEDDING_LIMITS';

export interface CompanyKnowledgeEmbeddingLimits {
  batchSize: number;
  requestsPerMinute: number;
  chunksPerDay: number;
}

function positiveInteger(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  max: number,
) {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < 1 || value > max)
    throw new Error(`${name} must be an integer between 1 and ${max}`);
  return value;
}

export function companyKnowledgeEmbeddingLimits(
  env: NodeJS.ProcessEnv = process.env,
): CompanyKnowledgeEmbeddingLimits {
  return {
    batchSize: positiveInteger(
      env,
      'COMPANY_KNOWLEDGE_EMBEDDING_BATCH_SIZE',
      50,
      100,
    ),
    requestsPerMinute: positiveInteger(
      env,
      'COMPANY_KNOWLEDGE_EMBEDDING_REQUESTS_PER_MINUTE',
      10,
      1_000,
    ),
    chunksPerDay: positiveInteger(
      env,
      'COMPANY_KNOWLEDGE_EMBEDDING_CHUNKS_PER_DAY',
      1_000,
      1_000_000,
    ),
  };
}

export class CompanyKnowledgeEmbeddingBudget {
  constructor(
    private readonly budget: CompanyKnowledgeEmbeddingLimits,
    private readonly limits: LimitsService,
  ) {}

  async take(
    chunks: number,
    today: { used: number; endsAt: number },
    now = Date.now(),
  ): Promise<{ waitMs: number; limitedBy: 'minute' | 'day' | null }> {
    if (today.used + chunks > this.budget.chunksPerDay)
      return { waitMs: Math.max(1, today.endsAt - now), limitedBy: 'day' };
    const { waitsMs } = await this.limits.take([
      {
        key: 'document-embedding:shared',
        limit: this.budget.requestsPerMinute,
        windowMs: 60_000,
      },
    ]);
    return { waitMs: waitsMs[0], limitedBy: waitsMs[0] ? 'minute' : null };
  }
}

/** Midnight to midnight in the company's business time zone. */
export function businessDay(now: Date, timezone: string) {
  const p = zonedParts(now, timezone);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return {
    start: zonedTime(p.year, p.month, p.day, 0, timezone),
    end: zonedTime(
      next.getUTCFullYear(),
      next.getUTCMonth() + 1,
      next.getUTCDate(),
      0,
      timezone,
    ),
  };
}

type Claim = {
  id: number;
  documentId: number;
  revisionId: number;
  title: string;
  leaseToken: string;
};

type PendingChunk = {
  id: number;
  text: string;
  sectionPath: unknown;
};

class LeaseLostError extends Error {}
class StorageError extends Error {}

function vectorLiteral(values: readonly number[]): string {
  return `[${values.join(',')}]`;
}

function sectionTitle(documentTitle: string, sectionPath: unknown): string {
  const path = Array.isArray(sectionPath)
    ? sectionPath.filter((part): part is string => typeof part === 'string')
    : [];
  return [documentTitle, ...path].join(' > ');
}

/**
 * Why a published version is still waiting for search setup. Stored in
 * searchIndexError while the status stays PENDING (QA M3: four documents
 * waited a day with no reason anywhere), and cleared once embedding resumes.
 */
export const WAITING_MESSAGES = {
  dailyLimit: "Waiting for tomorrow's search limit",
  quota:
    "Waiting: Gemini's usage limit was reached. It continues automatically.",
} as const;

/**
 * A daily-limit wait is checked again every minute rather than stored until
 * midnight, so a higher limit continues at once; the count itself comes
 * from stored data, so checking again never bypasses it.
 */
const BUDGET_RECHECK_MS = 60_000;

const FAILURE_MESSAGES: Record<string, string> = {
  storage: 'Search data could not be saved. Check the server logs.',
  rejected:
    'The embedding service rejected the request. Check the Gemini key and model.',
  invalid: 'The embedding service returned an unexpected response.',
  timeout: 'The embedding service did not respond in time.',
  unavailable: 'The embedding service is unavailable.',
};

@Injectable()
export class CompanyKnowledgeEmbeddingWorker
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(CompanyKnowledgeEmbeddingWorker.name);
  private readonly budget: CompanyKnowledgeEmbeddingBudget;
  private stop?: () => void;
  private running?: Promise<void>;
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: CompanyKnowledgeEmbeddingProvider,
    private readonly statusGateway: CompanyKnowledgeStatusGateway,
    @Inject(COMPANY_KNOWLEDGE_EMBEDDING_LIMITS)
    private readonly limits: CompanyKnowledgeEmbeddingLimits,
    sharedLimits: LimitsService,
  ) {
    this.budget = new CompanyKnowledgeEmbeddingBudget(limits, sharedLimits);
  }

  onApplicationBootstrap() {
    if (!this.embeddings.enabled) {
      this.logger.log(
        'Company Knowledge embeddings are disabled (no GEMINI_API_KEY).',
      );
      return;
    }
    this.stop = startJob(
      () => this.trigger(),
      COMPANY_KNOWLEDGE_EMBEDDING_POLL_INTERVAL_MS,
    );
  }

  async onModuleDestroy() {
    this.stopping = true;
    this.stop?.();
    await this.running;
  }

  trigger() {
    if (this.stopping || this.running) return this.running;
    this.running = trackWorkerRun('knowledgeEmbeddings', () =>
      this.processNext(),
    )
      .catch((error: unknown) => {
        this.logger.error('Company Knowledge embedding failed', error);
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  /** Chunks prepared for search since midnight (business time zone). */
  private async usedToday() {
    const now = new Date();
    const day = businessDay(now, runtimeSettings().businessTimezone);
    const rows = await this.prisma.$queryRaw<Array<{ used: number }>>`
      SELECT count(*)::int AS "used"
      FROM "CompanyKnowledgeChunkEmbedding"
      WHERE "createdAt" >= ${day.start}
    `;
    return { used: rows[0]?.used ?? 0, endsAt: day.end.getTime() };
  }

  private async processNext() {
    const claim = await this.claimNext();
    if (claim) await this.processClaim(claim);
  }

  private async claimNext(): Promise<Claim | null> {
    const leaseToken = randomUUID();
    const rows = await this.prisma.$queryRaw<Array<Omit<Claim, 'leaseToken'>>>`
      WITH candidate AS (
        SELECT version."id"
        FROM "CompanyKnowledgeDocumentVersion" version
        WHERE version."status" = 'PUBLISHED'
          AND version."searchIndexStatus" = 'PENDING'
          AND version."approvedExtractionRevisionId" IS NOT NULL
          AND (version."searchIndexNextAttemptAt" IS NULL
               OR version."searchIndexNextAttemptAt" <= CURRENT_TIMESTAMP)
          AND (version."searchIndexLeaseExpiresAt" IS NULL
               OR version."searchIndexLeaseExpiresAt" <= CURRENT_TIMESTAMP)
        ORDER BY version."approvedAt" ASC, version."id" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE "CompanyKnowledgeDocumentVersion" AS version
      SET "searchIndexLeaseToken" = ${leaseToken}::uuid,
          "searchIndexLeaseExpiresAt" =
            CURRENT_TIMESTAMP + (${COMPANY_KNOWLEDGE_EMBEDDING_LEASE_MS} * INTERVAL '1 millisecond')
      FROM candidate, "CompanyKnowledgeDocument" document
      WHERE version."id" = candidate."id"
        AND document."id" = version."documentId"
      RETURNING version."id", version."documentId",
                version."approvedExtractionRevisionId" AS "revisionId",
                document."title"
    `;
    return rows[0] ? { ...rows[0], leaseToken } : null;
  }

  private async processClaim(claim: Claim) {
    const model = this.embeddings.model;
    try {
      while (!this.stopping) {
        const pending = await this.prisma.$queryRaw<PendingChunk[]>`
          SELECT chunk."id", chunk."text", chunk."sectionPath"
          FROM "CompanyKnowledgeChunk" chunk
          WHERE chunk."revisionId" = ${claim.revisionId}
            AND NOT EXISTS (
              SELECT 1
              FROM "CompanyKnowledgeChunkEmbedding" embedding
              WHERE embedding."chunkId" = chunk."id"
                AND embedding."model" = ${model}
            )
          ORDER BY chunk."ordinal" ASC
          LIMIT ${this.limits.batchSize}
        `;
        if (pending.length === 0) {
          await this.finish(claim, 'READY', null);
          return;
        }

        const { waitMs: wait, limitedBy } = await this.budget.take(
          pending.length,
          await this.usedToday(),
        );
        if (wait > 0) {
          if (limitedBy === 'day')
            await this.postpone(
              claim,
              Math.min(wait, BUDGET_RECHECK_MS),
              WAITING_MESSAGES.dailyLimit,
            );
          else await this.postpone(claim, wait);
          return;
        }

        let vectors: number[][];
        try {
          vectors = await this.embeddings.embedDocuments(
            pending.map((chunk) => ({
              title: sectionTitle(claim.title, chunk.sectionPath),
              text: chunk.text,
            })),
          );
        } catch (error) {
          await this.handleFailure(claim, error);
          return;
        }
        try {
          await this.store(claim, pending, vectors, model);
        } catch (error) {
          if (error instanceof LeaseLostError) throw error;
          this.logger.error(
            `Storing embeddings failed for version ${claim.id}`,
            error,
          );
          await this.handleFailure(claim, new StorageError());
          return;
        }
      }
      await this.release(claim);
    } catch (error) {
      if (error instanceof LeaseLostError) return;
      throw error;
    }
  }

  private async store(
    claim: Claim,
    chunks: readonly PendingChunk[],
    vectors: readonly number[][],
    model: string,
  ) {
    await this.prisma.$transaction(async (db) => {
      const owned = await db.$queryRaw<Array<{ id: number }>>`
        SELECT "id"
        FROM "CompanyKnowledgeDocumentVersion"
        WHERE "id" = ${claim.id}
          AND "status" = 'PUBLISHED'
          AND "approvedExtractionRevisionId" = ${claim.revisionId}
          AND "searchIndexLeaseToken" = ${claim.leaseToken}::uuid
        FOR UPDATE
      `;
      if (owned.length === 0) throw new LeaseLostError();
      for (const [index, chunk] of chunks.entries()) {
        await db.$executeRaw`
          INSERT INTO "CompanyKnowledgeChunkEmbedding"
            ("chunkId", "revisionId", "model", "embedding")
          VALUES (
            ${chunk.id},
            ${claim.revisionId},
            ${model},
            ${vectorLiteral(vectors[index])}::public.vector
          )
          ON CONFLICT ("chunkId", "model") DO NOTHING
        `;
      }
      await db.$executeRaw`
        UPDATE "CompanyKnowledgeDocumentVersion"
        SET "searchIndexLeaseExpiresAt" =
              CURRENT_TIMESTAMP + (${COMPANY_KNOWLEDGE_EMBEDDING_LEASE_MS} * INTERVAL '1 millisecond'),
            "searchIndexError" = NULL
        WHERE "id" = ${claim.id}
          AND "searchIndexLeaseToken" = ${claim.leaseToken}::uuid
      `;
    });
  }

  private async handleFailure(claim: Claim, error: unknown) {
    if (
      error instanceof CompanyKnowledgeEmbeddingError &&
      error.kind === 'quota'
    ) {
      this.logger.warn(
        `Gemini embedding quota reached; retrying version ${claim.id} later`,
      );
      await this.postpone(
        claim,
        error.retryAfterMs ?? 60_000,
        WAITING_MESSAGES.quota,
      );
      return;
    }
    const kind =
      error instanceof CompanyKnowledgeEmbeddingError
        ? error.kind
        : error instanceof StorageError
          ? 'storage'
          : 'unavailable';
    this.logger.warn(`Embedding failed for version ${claim.id}: ${kind}`);
    const attempts = await this.prisma.$queryRaw<Array<{ attempts: number }>>`
      UPDATE "CompanyKnowledgeDocumentVersion"
      SET "searchIndexAttempts" = "searchIndexAttempts" + 1
      WHERE "id" = ${claim.id}
        AND "searchIndexLeaseToken" = ${claim.leaseToken}::uuid
      RETURNING "searchIndexAttempts" AS "attempts"
    `;
    const count = attempts[0]?.attempts;
    if (count === undefined) return;
    if (
      kind === 'rejected' ||
      count >= COMPANY_KNOWLEDGE_EMBEDDING_MAX_ATTEMPTS
    ) {
      await this.finish(
        claim,
        'FAILED',
        FAILURE_MESSAGES[kind] ?? FAILURE_MESSAGES.unavailable,
      );
      return;
    }
    await this.postpone(claim, 30_000 * 2 ** (count - 1));
  }

  /** A reason, when given, is shown on the document while it waits. */
  private async postpone(claim: Claim, delayMs: number, reason?: string) {
    await this.prisma.$executeRaw`
      UPDATE "CompanyKnowledgeDocumentVersion"
      SET "searchIndexNextAttemptAt" =
            CURRENT_TIMESTAMP + (${Math.max(1_000, Math.ceil(delayMs))} * INTERVAL '1 millisecond'),
          "searchIndexError" = COALESCE(${reason ?? null}::varchar, "searchIndexError"),
          "searchIndexLeaseToken" = NULL,
          "searchIndexLeaseExpiresAt" = NULL
      WHERE "id" = ${claim.id}
        AND "searchIndexLeaseToken" = ${claim.leaseToken}::uuid
    `;
  }

  private async release(claim: Claim) {
    await this.prisma.$executeRaw`
      UPDATE "CompanyKnowledgeDocumentVersion"
      SET "searchIndexLeaseToken" = NULL,
          "searchIndexLeaseExpiresAt" = NULL
      WHERE "id" = ${claim.id}
        AND "searchIndexLeaseToken" = ${claim.leaseToken}::uuid
    `;
  }

  private async finish(
    claim: Claim,
    status: 'READY' | 'FAILED',
    error: string | null,
  ) {
    const updated = await this.prisma.$queryRaw<
      Array<{ processingStartedAt: Date | null; updatedAt: Date }>
    >`
      UPDATE "CompanyKnowledgeDocumentVersion"
      SET "searchIndexStatus" = ${status}::"CompanyKnowledgeSearchIndexStatus",
          "searchIndexError" = ${error},
          "searchIndexedAt" = CASE WHEN ${status} = 'READY' THEN CURRENT_TIMESTAMP ELSE NULL END,
          "searchIndexNextAttemptAt" = NULL,
          "searchIndexLeaseToken" = NULL,
          "searchIndexLeaseExpiresAt" = NULL,
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${claim.id}
        AND "status" = 'PUBLISHED'
        AND "approvedExtractionRevisionId" = ${claim.revisionId}
        AND "searchIndexLeaseToken" = ${claim.leaseToken}::uuid
      RETURNING "processingStartedAt", "updatedAt"
    `;
    if (!updated[0]) return;
    await this.statusGateway.emitStatus({
      documentId: claim.documentId,
      versionId: claim.id,
      status: 'PUBLISHED',
      stage: null,
      processingStartedAt: updated[0].processingStartedAt,
      updatedAt: updated[0].updatedAt,
    });
  }
}
