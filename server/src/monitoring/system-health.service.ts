import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { COMPANY_KNOWLEDGE_EMBEDDING_POLL_INTERVAL_MS } from '../company-knowledge/company-knowledge-embedding.worker';
import { COMPANY_KNOWLEDGE_QUEUE_POLL_INTERVAL_MS } from '../company-knowledge/company-knowledge-processing.worker';
import { HELP_EMBEDDING_INTERVAL_MS } from '../help/help-embedding.worker';
import { NOTIFICATION_EMAIL_SWEEP_INTERVAL_MS } from '../notifications/notification-email.config';
import { AUTO_CLOSE_SWEEP_INTERVAL_MS } from '../tickets/auto-close.scheduler';
import { TICKET_REMINDER_SWEEP_INTERVAL_MS } from '../tickets/ticket-reminders.config';
import { DATA_EXPORT_POLL_INTERVAL_MS } from '../privacy/exports/data-export.config';
import { ASSISTANT_SUMMARY_INTERVAL_MS } from '../ai/assistant/assistant-summary.config';
import {
  WORKER_NAMES,
  workerRunStates,
  type WorkerName,
} from '../observability/worker-runs';
import {
  doclingCheck,
  doclingConfigured,
  geminiCheck,
  smtpCheck,
  geminiConfigured,
  mailCheck,
} from './service-checks';
import { WorkerHeartbeatService } from './worker-heartbeat.service';
import { LimitsService } from '../limits/limits.service';
import { BackupService } from '../backup/backup.service';

const WORKERS: Record<
  WorkerName,
  { label: string; everyMs: number; needsGemini?: boolean }
> = {
  notificationEmails: {
    label: 'Email queue',
    everyMs: NOTIFICATION_EMAIL_SWEEP_INTERVAL_MS,
  },
  autoClose: { label: 'Auto-close', everyMs: AUTO_CLOSE_SWEEP_INTERVAL_MS },
  ticketReminders: {
    label: 'Reminders and SLA escalations',
    everyMs: TICKET_REMINDER_SWEEP_INTERVAL_MS,
  },
  helpEmbeddings: {
    label: 'Help article embeddings',
    everyMs: HELP_EMBEDDING_INTERVAL_MS,
    needsGemini: true,
  },
  knowledgeEmbeddings: {
    label: 'Company knowledge embeddings',
    everyMs: COMPANY_KNOWLEDGE_EMBEDDING_POLL_INTERVAL_MS,
    needsGemini: true,
  },
  documentProcessing: {
    label: 'Document processing (Docling)',
    everyMs: COMPANY_KNOWLEDGE_QUEUE_POLL_INTERVAL_MS,
  },
  retention: { label: 'Data retention (daily)', everyMs: 24 * 60 * 60 * 1000 },
  dataExports: { label: 'Data exports', everyMs: DATA_EXPORT_POLL_INTERVAL_MS },
  assistantSummaries: {
    label: 'Assistant chat summaries',
    everyMs: ASSISTANT_SUMMARY_INTERVAL_MS,
    needsGemini: true,
  },
};

const MAIL_DOWN =
  "The mail server can't be reached. Emails wait and are sent when it is back.";

/** A run longer than this is reported as stuck. */
export const STUCK_RUN_MS = 30 * 60 * 1000;
export const lateAfterMs = (everyMs: number) =>
  Math.max(everyMs * 2, 60 * 1000);

export type WorkerStatus =
  'OK' | 'RUNNING' | 'FAILING' | 'LATE' | 'STUCK' | 'WAITING' | 'DISABLED';

type Run = {
  lastStartedAt: Date | null;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
  consecutiveFailures: number;
};

export function workerStatus(
  run: Run | undefined,
  everyMs: number,
  options: { disabled: boolean; runningHere: boolean; uptimeMs: number },
  now = Date.now(),
): WorkerStatus {
  if (options.disabled) return 'DISABLED';
  const finished = Math.max(
    run?.lastSuccessAt?.getTime() ?? 0,
    run?.lastFailureAt?.getTime() ?? 0,
  );
  const started = run?.lastStartedAt?.getTime() ?? 0;
  if (options.runningHere || started > finished)
    return now - started > STUCK_RUN_MS ? 'STUCK' : 'RUNNING';
  const late = lateAfterMs(everyMs);
  if (!finished) return options.uptimeMs > late ? 'LATE' : 'WAITING';
  if (now - finished > late) return 'LATE';
  return run && run.consecutiveFailures > 0 ? 'FAILING' : 'OK';
}

@Injectable()
export class SystemHealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly heartbeats: WorkerHeartbeatService,
    private readonly backups: BackupService,
    private readonly limits: LimitsService,
  ) {}

  async database() {
    const started = Date.now();
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { ok: true, latencyMs: Date.now() - started };
    } catch {
      return { ok: false, latencyMs: Date.now() - started };
    }
  }

  /** Readiness: the database answers and mail and Docling settings are valid. */
  async readiness() {
    const database = await this.database();
    const mail = mailCheck();
    const docling = doclingConfigured().check;
    const ready = database.ok && !mail.invalid && !docling.invalid;
    return {
      status: ready ? ('ready' as const) : ('not ready' as const),
      checks: {
        database: database.ok ? 'ok' : 'unreachable',
        mail: mail.invalid ? 'invalid settings' : 'ok',
        docling: docling.invalid
          ? 'invalid settings'
          : docling.configured
            ? 'ok'
            : 'off',
      },
    };
  }

  async report() {
    await this.heartbeats.flush();
    const now = Date.now();
    const uptimeMs = Math.round(process.uptime() * 1000);
    const [database, saved, queues, docling, gemini, backup, mail, valkey] =
      await Promise.all([
        this.database(),
        this.prisma.workerHeartbeat.findMany(),
        this.queues(),
        doclingCheck(),
        geminiCheck(),
        this.backups.status(new Date(now)),
        smtpCheck(),
        this.limits.check(),
      ]);
    const local = workerRunStates();
    const byName = new Map(saved.map((row) => [row.name, row]));
    const workers = WORKER_NAMES.map((name) => {
      const definition = WORKERS[name];
      const run = byName.get(name);
      const disabled = Boolean(definition.needsGemini) && !geminiConfigured();
      const status = workerStatus(
        run,
        definition.everyMs,
        {
          disabled,
          runningHere: local.get(name)?.running ?? false,
          uptimeMs,
        },
        now,
      );
      const mailDown =
        name === 'notificationEmails' &&
        mail.reachable === false &&
        status === 'OK';
      return {
        name,
        label: definition.label,
        everyMs: definition.everyMs,
        status: mailDown ? ('FAILING' as const) : status,
        lastStartedAt: run?.lastStartedAt ?? null,
        lastSuccessAt: run?.lastSuccessAt ?? null,
        lastFailureAt: run?.lastFailureAt ?? null,
        lastError: mailDown ? MAIL_DOWN : (run?.lastError ?? null),
        consecutiveFailures: run?.consecutiveFailures ?? 0,
        lastDurationMs: run?.lastDurationMs ?? null,
      };
    });
    return {
      checkedAt: new Date(now),
      server: {
        startedAt: new Date(now - uptimeMs),
        uptimeSeconds: Math.round(uptimeMs / 1000),
        nodeVersion: process.version,
        memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      },
      database,
      workers,
      queues,
      backup,
      services: { mail, docling, gemini, valkey },
    };
  }

  private async queues() {
    const day = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [emails, sentToday, help, versions, indexing, invitations, delayed] =
      await Promise.all([
        this.prisma.notificationEmail.groupBy({
          by: ['status'],
          where: { status: { in: ['PENDING', 'FAILED'] } },
          _count: { _all: true },
        }),
        this.prisma.notificationEmail.count({
          where: { status: 'SENT', sentAt: { gte: day } },
        }),
        this.prisma.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) AS count
          FROM "HelpArticle" article
          LEFT JOIN "HelpArticleEmbedding" embedding
            ON embedding."articleId" = article."id"
          WHERE article."status" <> 'ARCHIVED'
            AND article."publishedVersionId" IS NOT NULL
            AND (embedding."articleId" IS NULL
                 OR embedding."versionId" <> article."publishedVersionId")
        `,
        this.prisma.companyKnowledgeDocumentVersion.groupBy({
          by: ['status'],
          where: { status: { in: ['UPLOADED', 'PROCESSING', 'FAILED'] } },
          _count: { _all: true },
        }),
        this.prisma.companyKnowledgeDocumentVersion.groupBy({
          by: ['searchIndexStatus'],
          where: {
            status: 'PUBLISHED',
            searchIndexStatus: { in: ['PENDING', 'FAILED'] },
          },
          _count: { _all: true },
        }),
        this.prisma.accountInvitationEmail.groupBy({
          by: ['status'],
          where: { status: { in: ['PENDING', 'FAILED'] } },
          _count: { _all: true },
        }),
        // Waiting with a reason (a usage limit), not just queued.
        this.prisma.companyKnowledgeDocumentVersion.groupBy({
          by: ['searchIndexError'],
          where: {
            status: 'PUBLISHED',
            searchIndexStatus: 'PENDING',
            searchIndexError: { not: null },
          },
          _count: { _all: true },
        }),
      ]);
    const count = <T extends { _count: { _all: number } }>(
      rows: T[],
      match: (row: T) => boolean,
    ) => rows.find(match)?._count._all ?? 0;
    return {
      emails: {
        waiting: count(emails, (row) => row.status === 'PENDING'),
        failed: count(emails, (row) => row.status === 'FAILED'),
        sentLast24h: sentToday,
      },
      invitations: {
        waiting: count(invitations, (row) => row.status === 'PENDING'),
        failed: count(invitations, (row) => row.status === 'FAILED'),
      },
      helpEmbeddings: { waiting: Number(help[0]?.count ?? 0) },
      documentProcessing: {
        waiting: count(versions, (row) => row.status === 'UPLOADED'),
        processing: count(versions, (row) => row.status === 'PROCESSING'),
        failed: count(versions, (row) => row.status === 'FAILED'),
      },
      knowledgeEmbeddings: {
        waiting: count(indexing, (row) => row.searchIndexStatus === 'PENDING'),
        failed: count(indexing, (row) => row.searchIndexStatus === 'FAILED'),
        delayed: delayed.reduce((sum, row) => sum + row._count._all, 0),
        delayReason: delayed[0]?.searchIndexError ?? null,
      },
    };
  }
}
