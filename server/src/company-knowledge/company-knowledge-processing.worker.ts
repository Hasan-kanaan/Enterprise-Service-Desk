import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { CompanyKnowledgeTextExtractionService } from './company-knowledge-text-extraction.service';
import {
  COMPANY_KNOWLEDGE_DOCLING_TASK_PORT,
  type CompanyKnowledgeDoclingTaskPort,
  type CompanyKnowledgeDoclingTaskStatus,
} from './company-knowledge-docling-task.port';
import {
  COMPANY_KNOWLEDGE_PROCESSING_STAGE,
  CompanyKnowledgeStatusGateway,
} from './company-knowledge-status.gateway';

export const COMPANY_KNOWLEDGE_QUEUE_POLL_INTERVAL_MS = 1_000;
export const COMPANY_KNOWLEDGE_PROCESSING_LEASE_MS = 60_000;
export const COMPANY_KNOWLEDGE_DOCLING_POLL_INTERVAL_MS = 1_000;

const PDF_CONTENT_TYPE = 'application/pdf';
const EXTRACTION_FAILURE =
  'Text extraction failed. Verify the file is valid and retry.';
const DOCLING_SUBMISSION_UNKNOWN =
  'Docling submission outcome is unknown. Resolve the attempt before retrying.';
const DOCLING_FAILURE =
  'Document conversion failed. Verify the file is valid and retry.';

type ClaimedVersion = {
  id: number;
  documentId: number;
  storageKey: string;
  contentType: string;
  processingStartedAt: Date;
  updatedAt: Date;
  previousStatus: 'UPLOADED' | 'PROCESSING';
  leaseToken: string;
  doclingAttemptId?: number;
  doclingAttemptState?: string;
  doclingTaskId?: string | null;
  doclingAttemptCreated?: boolean;
};

type UpdatedVersion = {
  id: number;
  documentId: number;
  processingStartedAt: Date;
  updatedAt: Date;
};

@Injectable()
export class CompanyKnowledgeProcessingWorker
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(CompanyKnowledgeProcessingWorker.name);
  private readonly workerId = randomUUID();
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly extraction: CompanyKnowledgeTextExtractionService,
    private readonly statusGateway: CompanyKnowledgeStatusGateway,
    @Optional()
    @Inject(COMPANY_KNOWLEDGE_DOCLING_TASK_PORT)
    private readonly doclingTasks?: CompanyKnowledgeDoclingTaskPort,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.trigger();
    }, COMPANY_KNOWLEDGE_QUEUE_POLL_INTERVAL_MS);
    this.timer.unref();
    void this.trigger();
  }

  trigger() {
    if (this.stopping || this.running) return this.running;
    this.running = this.processNext()
      .catch((error: unknown) => {
        this.logger.error('Company Knowledge queue polling failed', error);
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  async onModuleDestroy() {
    this.stopping = true;
    clearInterval(this.timer);
    await this.running;
  }

  private async processNext() {
    const claim = await this.claimNext();
    if (claim) {
      await this.statusGateway.emitStatus({
        documentId: claim.documentId,
        versionId: claim.id,
        status: 'PROCESSING',
        stage: COMPANY_KNOWLEDGE_PROCESSING_STAGE,
        processingStartedAt: claim.processingStartedAt,
        updatedAt: claim.updatedAt,
      });
      await this.processClaim(claim);
    }
  }

  private claimNext() {
    const leaseToken = randomUUID();
    return this.prisma.$transaction(async (db) => {
      const rows = await db.$queryRaw<
        Omit<ClaimedVersion, 'leaseToken' | 'doclingAttemptId'>[]
      >`
        WITH candidate AS (
          SELECT "id", "status"
          FROM "CompanyKnowledgeDocumentVersion"
          WHERE (
            "status" = 'UPLOADED'
            OR (
              "status" = 'PROCESSING'
              AND "processingLeaseExpiresAt" <= CURRENT_TIMESTAMP
            )
          )
            AND (
              ${this.doclingTasks !== undefined}::boolean
              OR "contentType" <> ${PDF_CONTENT_TYPE}
              OR NOT EXISTS (
                SELECT 1
                FROM "CompanyKnowledgeDoclingAttempt" attempt
                WHERE attempt."versionId" = "CompanyKnowledgeDocumentVersion"."id"
              )
            )
          ORDER BY "createdAt" ASC, "id" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE "CompanyKnowledgeDocumentVersion" AS version
        SET "status" = 'PROCESSING',
            "processingStartedAt" = COALESCE("processingStartedAt", CURRENT_TIMESTAMP),
            "processingWorkerId" = ${this.workerId}::uuid,
            "processingLeaseToken" = ${leaseToken}::uuid,
            "processingLeaseExpiresAt" =
              CURRENT_TIMESTAMP + (${COMPANY_KNOWLEDGE_PROCESSING_LEASE_MS} * INTERVAL '1 millisecond'),
            "processingError" = NULL,
            "updatedAt" = CURRENT_TIMESTAMP
        FROM candidate
        WHERE version."id" = candidate."id"
        RETURNING version."id", version."documentId", version."storageKey",
                  version."contentType", version."processingStartedAt",
                  version."updatedAt", candidate."status" AS "previousStatus"
      `;
      const row = rows[0];
      if (!row) return null;

      const claimed: ClaimedVersion = { ...row, leaseToken };
      if (row.contentType !== PDF_CONTENT_TYPE || !this.doclingTasks)
        return claimed;

      const previousAttempt = await db.companyKnowledgeDoclingAttempt.findFirst(
        {
          where: { versionId: row.id },
          orderBy: { attemptNumber: 'desc' },
          select: {
            id: true,
            attemptNumber: true,
            state: true,
            doclingTaskId: true,
          },
        },
      );

      const canResume =
        previousAttempt?.state === 'SUBMITTING' ||
        previousAttempt?.state === 'SUBMISSION_UNKNOWN' ||
        previousAttempt?.state === 'SUBMITTED';
      const isRecovery = row.previousStatus === 'PROCESSING';
      if (previousAttempt && (canResume || isRecovery)) {
        claimed.doclingAttemptId = previousAttempt.id;
        claimed.doclingAttemptState = previousAttempt.state;
        claimed.doclingTaskId = previousAttempt.doclingTaskId;
        return claimed;
      }
      if (
        previousAttempt &&
        previousAttempt.state !== 'FAILED' &&
        previousAttempt.state !== 'ABANDONED'
      )
        throw new Error('Company Knowledge Docling attempt is not retryable');
      const attempt = await db.companyKnowledgeDoclingAttempt.create({
        data: {
          versionId: row.id,
          attemptNumber: (previousAttempt?.attemptNumber ?? 0) + 1,
          state: 'SUBMITTING',
        },
        select: { id: true, state: true, doclingTaskId: true },
      });
      claimed.doclingAttemptId = attempt.id;
      claimed.doclingAttemptState = attempt.state;
      claimed.doclingTaskId = attempt.doclingTaskId;
      claimed.doclingAttemptCreated = true;
      return claimed;
    });
  }

  private async processClaim(claim: ClaimedVersion) {
    let leaseLost = false;
    let renewing: Promise<void> | undefined;
    const renew = () => {
      if (renewing || leaseLost) return;
      renewing = this.renewLease(claim)
        .then((renewed) => {
          if (!renewed) leaseLost = true;
        })
        .catch((error: unknown) => {
          leaseLost = true;
          this.logger.error(
            `Company Knowledge lease renewal failed for version ${claim.id}`,
            error,
          );
        })
        .finally(() => {
          renewing = undefined;
        });
    };
    const heartbeat = setInterval(
      renew,
      Math.floor(COMPANY_KNOWLEDGE_PROCESSING_LEASE_MS / 3),
    );
    heartbeat.unref();

    try {
      if (claim.doclingAttemptId !== undefined && this.doclingTasks) {
        await this.processDoclingAttempt(claim, () => leaseLost);
        return;
      }

      let text: string;
      try {
        text = await this.extraction.extract(
          claim.storageKey,
          claim.contentType,
        );
      } catch {
        if (!leaseLost) await this.failLegacy(claim);
        this.logger.warn(
          `Company Knowledge extraction failed for version ${claim.id}`,
        );
        return;
      }
      if (!leaseLost) await this.completeLegacy(claim, text);
    } finally {
      clearInterval(heartbeat);
      await renewing;
    }
  }

  private async processDoclingAttempt(
    claim: ClaimedVersion,
    hasLostLease: () => boolean,
  ) {
    const attemptId = claim.doclingAttemptId!;
    if (claim.doclingAttemptCreated) {
      if (hasLostLease()) return;
      let taskId: string;
      try {
        taskId = await this.doclingTasks!.submit(claim.storageKey);
      } catch {
        if (!hasLostLease()) await this.markSubmissionUnknown(claim, attemptId);
        return;
      }
      if (
        typeof taskId !== 'string' ||
        taskId.trim().length === 0 ||
        taskId.length > 255
      ) {
        if (!hasLostLease()) await this.markSubmissionUnknown(claim, attemptId);
        return;
      }
      taskId = taskId.trim();
      const attached = await this.attachTaskId(attemptId, taskId);
      if (!attached || hasLostLease()) return;
      claim.doclingTaskId = taskId;
      claim.doclingAttemptState = 'SUBMITTED';
    } else if (
      claim.doclingAttemptState === 'SUBMITTING' ||
      claim.doclingAttemptState === 'SUBMISSION_UNKNOWN'
    ) {
      if (!hasLostLease()) await this.markSubmissionUnknown(claim, attemptId);
      return;
    } else if (
      claim.doclingAttemptState !== 'SUBMITTED' ||
      !claim.doclingTaskId
    ) {
      if (!hasLostLease()) await this.failUnprocessableAttempt(claim);
      return;
    }

    if (
      claim.doclingAttemptState !== 'SUBMITTED' ||
      !claim.doclingTaskId ||
      hasLostLease()
    )
      return;

    if (!(await this.renewLease(claim))) return;
    await this.pollDoclingTask(
      claim,
      attemptId,
      claim.doclingTaskId,
      hasLostLease,
    );
  }

  private async pollDoclingTask(
    claim: ClaimedVersion,
    attemptId: number,
    taskId: string,
    hasLostLease: () => boolean,
  ) {
    while (!this.stopping && !hasLostLease()) {
      let status: CompanyKnowledgeDoclingTaskStatus;
      try {
        status = await this.doclingTasks!.poll(taskId);
      } catch {
        this.logger.warn(
          `Docling status polling failed for Company Knowledge version ${claim.id}`,
        );
        return;
      }
      if (hasLostLease()) return;

      if (status === 'PENDING') {
        await new Promise((resolve) =>
          setTimeout(resolve, COMPANY_KNOWLEDGE_DOCLING_POLL_INTERVAL_MS),
        );
        continue;
      }
      if (status === 'FAILED') {
        await this.failDoclingAttempt(
          claim,
          attemptId,
          taskId,
          DOCLING_FAILURE,
        );
        return;
      }
      if (status !== 'SUCCEEDED') {
        this.logger.warn(
          `Docling returned an invalid status for Company Knowledge version ${claim.id}`,
        );
        return;
      }

      let markdown: unknown;
      try {
        markdown = await this.doclingTasks!.getMarkdown(taskId);
      } catch {
        this.logger.warn(
          `Docling result retrieval failed for Company Knowledge version ${claim.id}`,
        );
        return;
      }
      if (hasLostLease()) return;
      if (typeof markdown !== 'string' || markdown.trim().length === 0) {
        await this.failDoclingAttempt(
          claim,
          attemptId,
          taskId,
          DOCLING_FAILURE,
        );
        return;
      }
      await this.completeDoclingAttempt(claim, attemptId, taskId, markdown);
      return;
    }
  }

  private renewLease(claim: ClaimedVersion) {
    return this.prisma.$executeRaw`
      UPDATE "CompanyKnowledgeDocumentVersion"
      SET "processingLeaseExpiresAt" =
            CURRENT_TIMESTAMP + (${COMPANY_KNOWLEDGE_PROCESSING_LEASE_MS} * INTERVAL '1 millisecond'),
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${claim.id}
        AND "status" = 'PROCESSING'
        AND "processingWorkerId" = ${this.workerId}::uuid
        AND "processingLeaseToken" = ${claim.leaseToken}::uuid
        AND "processingLeaseExpiresAt" > CURRENT_TIMESTAMP
    `.then((updated) => updated === 1);
  }

  private async attachTaskId(attemptId: number, taskId: string) {
    const updated = await this.prisma.$executeRaw`
      UPDATE "CompanyKnowledgeDoclingAttempt"
      SET "state" = 'SUBMITTED',
          "doclingTaskId" = ${taskId},
          "submittedAt" = CURRENT_TIMESTAMP,
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${attemptId}
        AND "state" IN ('SUBMITTING', 'SUBMISSION_UNKNOWN')
        AND "doclingTaskId" IS NULL
    `;
    if (updated === 1) return true;
    const attempt = await this.prisma.companyKnowledgeDoclingAttempt.findUnique(
      {
        where: { id: attemptId },
        select: { state: true, doclingTaskId: true },
      },
    );
    return attempt?.state === 'SUBMITTED' && attempt.doclingTaskId === taskId;
  }

  private async markSubmissionUnknown(
    claim: ClaimedVersion,
    attemptId: number,
  ) {
    const result = await this.prisma.$transaction(async (db) => {
      const updated = await db.$queryRaw<UpdatedVersion[]>`
        UPDATE "CompanyKnowledgeDocumentVersion"
        SET "status" = 'FAILED',
            "processingWorkerId" = NULL,
            "processingLeaseToken" = NULL,
            "processingLeaseExpiresAt" = NULL,
            "processingError" = ${DOCLING_SUBMISSION_UNKNOWN},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${claim.id}
          AND "status" = 'PROCESSING'
          AND "processingWorkerId" = ${this.workerId}::uuid
          AND "processingLeaseToken" = ${claim.leaseToken}::uuid
          AND "processingLeaseExpiresAt" > CURRENT_TIMESTAMP
        RETURNING "id", "documentId", "processingStartedAt", "updatedAt"
      `;
      if (!updated[0]) return null;
      const attemptUpdated = await db.$executeRaw`
        UPDATE "CompanyKnowledgeDoclingAttempt"
        SET "state" = 'SUBMISSION_UNKNOWN',
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${attemptId}
          AND "state" IN ('SUBMITTING', 'SUBMISSION_UNKNOWN')
          AND "doclingTaskId" IS NULL
      `;
      if (attemptUpdated !== 1)
        throw new Error('Docling attempt changed while recording ambiguity');
      return updated[0];
    });
    if (result) await this.emitVersionStatus(result, 'FAILED');
  }

  private async completeDoclingAttempt(
    claim: ClaimedVersion,
    attemptId: number,
    taskId: string,
    markdown: string,
  ) {
    const result = await this.prisma.$transaction(async (db) => {
      const owned = await db.$queryRaw<Array<{ id: number }>>`
        SELECT "id"
        FROM "CompanyKnowledgeDocumentVersion"
        WHERE "id" = ${claim.id}
          AND "status" = 'PROCESSING'
          AND "processingWorkerId" = ${this.workerId}::uuid
          AND "processingLeaseToken" = ${claim.leaseToken}::uuid
          AND "processingLeaseExpiresAt" > CURRENT_TIMESTAMP
        FOR UPDATE
      `;
      if (owned.length === 0) return null;

      await db.companyKnowledgeExtractedText.create({
        data: { versionId: claim.id, text: markdown },
      });
      const attemptUpdated = await db.$executeRaw`
        UPDATE "CompanyKnowledgeDoclingAttempt"
        SET "state" = 'COMPLETED',
            "completedAt" = CURRENT_TIMESTAMP,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${attemptId}
          AND "state" = 'SUBMITTED'
          AND "doclingTaskId" = ${taskId}
      `;
      if (attemptUpdated !== 1)
        throw new Error('Docling attempt changed during completion');
      const updated = await db.$queryRaw<UpdatedVersion[]>`
        UPDATE "CompanyKnowledgeDocumentVersion"
        SET "status" = 'READY_FOR_REVIEW',
            "processingWorkerId" = NULL,
            "processingLeaseToken" = NULL,
            "processingLeaseExpiresAt" = NULL,
            "processingError" = NULL,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${claim.id}
          AND "status" = 'PROCESSING'
          AND "processingWorkerId" = ${this.workerId}::uuid
          AND "processingLeaseToken" = ${claim.leaseToken}::uuid
          AND "processingLeaseExpiresAt" > CURRENT_TIMESTAMP
        RETURNING "id", "documentId", "processingStartedAt", "updatedAt"
      `;
      if (!updated[0])
        throw new Error('Company Knowledge lease expired during completion');
      return updated[0];
    });
    if (result) await this.emitVersionStatus(result, 'READY_FOR_REVIEW');
  }

  private async failDoclingAttempt(
    claim: ClaimedVersion,
    attemptId: number,
    taskId: string,
    error: string,
  ) {
    const result = await this.prisma.$transaction(async (db) => {
      const updated = await db.$queryRaw<UpdatedVersion[]>`
        UPDATE "CompanyKnowledgeDocumentVersion"
        SET "status" = 'FAILED',
            "processingWorkerId" = NULL,
            "processingLeaseToken" = NULL,
            "processingLeaseExpiresAt" = NULL,
            "processingError" = ${error},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${claim.id}
          AND "status" = 'PROCESSING'
          AND "processingWorkerId" = ${this.workerId}::uuid
          AND "processingLeaseToken" = ${claim.leaseToken}::uuid
          AND "processingLeaseExpiresAt" > CURRENT_TIMESTAMP
        RETURNING "id", "documentId", "processingStartedAt", "updatedAt"
      `;
      if (!updated[0]) return null;
      const attemptUpdated = await db.$executeRaw`
        UPDATE "CompanyKnowledgeDoclingAttempt"
        SET "state" = 'FAILED',
            "failedAt" = CURRENT_TIMESTAMP,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${attemptId}
          AND "state" = 'SUBMITTED'
          AND "doclingTaskId" = ${taskId}
      `;
      if (attemptUpdated !== 1)
        throw new Error('Docling attempt changed during failure');
      return updated[0];
    });
    if (result) await this.emitVersionStatus(result, 'FAILED');
  }

  private async failUnprocessableAttempt(claim: ClaimedVersion) {
    const updated = await this.prisma.$queryRaw<UpdatedVersion[]>`
      UPDATE "CompanyKnowledgeDocumentVersion"
      SET "status" = 'FAILED',
          "processingWorkerId" = NULL,
          "processingLeaseToken" = NULL,
          "processingLeaseExpiresAt" = NULL,
          "processingError" = ${DOCLING_FAILURE},
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${claim.id}
        AND "status" = 'PROCESSING'
        AND "processingWorkerId" = ${this.workerId}::uuid
        AND "processingLeaseToken" = ${claim.leaseToken}::uuid
        AND "processingLeaseExpiresAt" > CURRENT_TIMESTAMP
      RETURNING "id", "documentId", "processingStartedAt", "updatedAt"
    `;
    if (updated[0]) await this.emitVersionStatus(updated[0], 'FAILED');
  }

  private async completeLegacy(claim: ClaimedVersion, text: string) {
    const result = await this.prisma.$transaction(async (db) => {
      const updated = await db.$queryRaw<UpdatedVersion[]>`
        UPDATE "CompanyKnowledgeDocumentVersion"
        SET "status" = 'READY_FOR_REVIEW',
            "processingWorkerId" = NULL,
            "processingLeaseToken" = NULL,
            "processingLeaseExpiresAt" = NULL,
            "processingError" = NULL,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${claim.id}
          AND "status" = 'PROCESSING'
          AND "processingWorkerId" = ${this.workerId}::uuid
          AND "processingLeaseToken" = ${claim.leaseToken}::uuid
          AND "processingLeaseExpiresAt" > CURRENT_TIMESTAMP
        RETURNING "id", "documentId", "processingStartedAt", "updatedAt"
      `;
      if (!updated[0]) return null;
      await db.companyKnowledgeExtractedText.create({
        data: { versionId: claim.id, text },
      });
      return updated[0];
    });
    if (result) await this.emitVersionStatus(result, 'READY_FOR_REVIEW');
  }

  private async failLegacy(claim: ClaimedVersion) {
    const updated = await this.prisma.$queryRaw<UpdatedVersion[]>`
      UPDATE "CompanyKnowledgeDocumentVersion"
      SET "status" = 'FAILED',
          "processingWorkerId" = NULL,
          "processingLeaseToken" = NULL,
          "processingLeaseExpiresAt" = NULL,
          "processingError" = ${EXTRACTION_FAILURE},
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${claim.id}
        AND "status" = 'PROCESSING'
        AND "processingWorkerId" = ${this.workerId}::uuid
        AND "processingLeaseToken" = ${claim.leaseToken}::uuid
        AND "processingLeaseExpiresAt" > CURRENT_TIMESTAMP
      RETURNING "id", "documentId", "processingStartedAt", "updatedAt"
    `;
    if (updated[0]) await this.emitVersionStatus(updated[0], 'FAILED');
  }

  private emitVersionStatus(
    version: UpdatedVersion,
    status: 'READY_FOR_REVIEW' | 'FAILED',
  ) {
    return this.statusGateway.emitStatus({
      documentId: version.documentId,
      versionId: version.id,
      status,
      stage: null,
      processingStartedAt: version.processingStartedAt,
      updatedAt: version.updatedAt,
    });
  }
}
