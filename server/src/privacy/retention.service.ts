import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { recordAudit } from '../audit/audit';
import { pgClient } from '../backup/pg-tools';
import { scheduledSlot } from '../backup/backup-schedule';
import { trackWorkerRun } from '../observability/worker-runs';
import { PrismaService } from '../prisma/prisma.service';
import { runtimeSettings } from '../settings/runtime-settings';
import { AttachmentStorage } from '../tickets/attachment-storage';
import {
  anonymizeTicket,
  deleteAnonymizedTicket,
  formerUserId,
} from './anonymize';
import { eraseUser, handoverWork, personOnHold } from './erasure';
import { removeEmptyMissingArticles } from '../help/missing-articles.service';
import {
  applyDue,
  daysAgo,
  FIXED_CLEANUP,
  parsePending,
  RetentionPeriods,
  RETENTION_DEFAULTS,
  RETENTION_FIELDS,
} from './retention-settings';

const LOCK_SQL = `SELECT pg_try_advisory_lock(hashtext('service-desk.retention')) AS locked`;
/** The daily run starts this long after the backup time, so the backup is first. */
export const RETENTION_AFTER_BACKUP_MINUTES = 60;
const BATCH = 100;

export type RetentionCounts = {
  settingsApplied: string[];
  ticketsAnonymized: number;
  ticketsDeleted: number;
  attachmentsRemoved: number;
  filesDeleted: number;
  fileFailures: number;
  sessionsDeleted: number;
  tokensDeleted: number;
  notificationsDeleted: number;
  auditRowsDeleted: number;
  auditIpsCleared: number;
  backupRunsDeleted: number;
  accountsErased: number;
  accountsSkipped: number;
  assistantMessagesDeleted: number;
  assistantConversationsDeleted: number;
};

/**
 * When a finished ticket finished: its close time, or for cancelled and
 * declined tickets (which have none) the end of their last work cycle.
 */
const FINISHED_AT = Prisma.sql`COALESCE(t."closedAt",
  (SELECT max(COALESCE(c."closedAt", c."endedAt")) FROM "TicketWorkCycle" c
    WHERE c."ticketId" = t.id),
  t."updatedAt")`;
const ASSISTANT_NOT_HELD = Prisma.sql`NOT EXISTS (SELECT 1 FROM "LegalHold" h
      WHERE h."releasedAt" IS NULL AND h."userId" = c."userId")`;
/** A hold on the ticket or its requester, as NOT_HELD reads it for tickets. */
const TICKET_HELD = (ids: Prisma.Sql) => Prisma.sql`EXISTS (SELECT 1
    FROM "LegalHold" h JOIN "Ticket" t
      ON h."ticketId" = t.id OR h."userId" = t."requesterId"
    WHERE h."releasedAt" IS NULL AND t.id::text IN (${ids}))`;
/** Ticket ids an assistant message `m` shows: a ticket, or a list of them. */
const MESSAGE_TICKETS = Prisma.sql`SELECT m."toolResult"->'ticket'->>'id'
    UNION ALL SELECT e->>'id' FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(m."toolResult"->'tickets') = 'array'
        THEN m."toolResult"->'tickets' ELSE '[]'::jsonb END) e`;
const MESSAGE_NOT_HELD = Prisma.sql`NOT ${TICKET_HELD(MESSAGE_TICKETS)}`;
const DRAFT_NOT_HELD = Prisma.sql`NOT ${TICKET_HELD(
  Prisma.sql`SELECT d."ticketId"::text`,
)}`;
const ASSISTANT_GONE = (cutoff: Date) => Prisma.sql`${ASSISTANT_NOT_HELD}
    AND (c."deletedAt" IS NOT NULL OR (c."createdAt" < ${cutoff}
      AND NOT EXISTS (SELECT 1 FROM "AssistantMessage" m
        WHERE m."conversationId" = c.id AND m."createdAt" >= ${cutoff})))
    AND NOT EXISTS (SELECT 1 FROM "AssistantMessage" m
      WHERE m."conversationId" = c.id AND NOT ${MESSAGE_NOT_HELD})
    AND NOT EXISTS (SELECT 1 FROM "AssistantTicketDraft" d
      WHERE d."conversationId" = c.id AND NOT ${DRAFT_NOT_HELD})`;
const FINISHED = Prisma.sql`t."status" IN ('CLOSED', 'CANCELLED', 'DECLINED')`;
const NOT_HELD = Prisma.sql`NOT EXISTS (SELECT 1 FROM "LegalHold" h
    WHERE h."releasedAt" IS NULL
      AND (h."ticketId" = t.id OR h."userId" = t."requesterId"))`;

@Injectable()
export class RetentionService {
  private readonly logger = new Logger('Retention');
  /** The run in progress in this process (tests wait on it). */
  current?: Promise<unknown>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: AttachmentStorage,
  ) {}

  async periods(): Promise<{
    periods: RetentionPeriods;
    pending: ReturnType<typeof parsePending>;
    lastRunAt: Date | null;
    updatedAt: Date | null;
  }> {
    const row = await this.prisma.retentionSettings.findUnique({
      where: { id: 1 },
    });
    if (!row)
      return {
        periods: { ...RETENTION_DEFAULTS },
        pending: {},
        lastRunAt: null,
        updatedAt: null,
      };
    const periods = { ...RETENTION_DEFAULTS };
    for (const field of RETENTION_FIELDS)
      (periods as Record<string, number | null>)[field] = row[field];
    return {
      periods,
      pending: parsePending(row.pending),
      lastRunAt: row.lastRunAt,
      updatedAt: row.updatedAt,
    };
  }

  /** Runs once a day, an hour after the backup time (business time). */
  async runScheduled(now = new Date()) {
    const settings = runtimeSettings();
    const minute =
      (settings.backupTimeMinute + RETENTION_AFTER_BACKUP_MINUTES) % 1440;
    const { slot, dueAt } = scheduledSlot(now, {
      backupTimeMinute: minute,
      businessTimezone: settings.businessTimezone,
    });
    if (now < dueAt) return 'waiting' as const;
    const done = async () => {
      const { lastRunAt } = await this.periods();
      return (
        lastRunAt !== null &&
        scheduledSlot(lastRunAt, {
          backupTimeMinute: minute,
          businessTimezone: settings.businessTimezone,
        }).slot === slot
      );
    };
    if (await done()) return 'done' as const;
    return this.run(now, done);
  }

  /** One full pass, under a lock so two server processes never overlap. */
  async run(now = new Date(), alreadyDone?: () => Promise<boolean>) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    const client = pgClient(url);
    await client.connect();
    try {
      const locked = await client.query<{ locked: boolean }>(LOCK_SQL);
      if (!locked.rows[0]?.locked) return 'busy' as const;
      if (await alreadyDone?.()) return 'done' as const;
      const run = trackWorkerRun('retention', () => this.pass(now));
      this.current = run;
      return await run;
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  private async pass(now: Date) {
    const counts: RetentionCounts = {
      settingsApplied: [],
      ticketsAnonymized: 0,
      ticketsDeleted: 0,
      attachmentsRemoved: 0,
      filesDeleted: 0,
      fileFailures: 0,
      sessionsDeleted: 0,
      tokensDeleted: 0,
      notificationsDeleted: 0,
      auditRowsDeleted: 0,
      auditIpsCleared: 0,
      backupRunsDeleted: 0,
      accountsErased: 0,
      accountsSkipped: 0,
      assistantMessagesDeleted: 0,
      assistantConversationsDeleted: 0,
    };
    const periods = await this.applyDueSettings(now, counts);
    await this.anonymizeTickets(now, periods, counts);
    if (periods.deleteAnonymizedAfterDays !== null)
      await this.deleteTickets(now, periods.deleteAnonymizedAfterDays, counts);
    await this.removeAttachments(now, periods.attachmentDays, counts);
    await this.purgeFiles(counts);
    await this.cleanUp(now, counts);
    await this.deleteAssistantConversations(
      now,
      periods.assistantConversationDays,
      counts,
    );
    await this.trimAudit(now, periods, counts);
    if (periods.autoEraseInactiveAfterDays !== null)
      await this.autoErase(now, periods.autoEraseInactiveAfterDays, counts);
    await this.prisma.$transaction(async (db) => {
      await db.retentionSettings.upsert({
        where: { id: 1 },
        create: { id: 1, lastRunAt: now },
        update: { lastRunAt: now },
      });
      await recordAudit(db, {
        action: 'retention.run',
        entityType: 'Retention',
        entityLabel: 'Retention run',
        scope: 'TECHNICAL',
        actor: null,
        details: { ...counts },
      });
    });
    this.logger.log({ msg: 'Retention run finished', ...counts });
    return counts;
  }

  private async applyDueSettings(now: Date, counts: RetentionCounts) {
    const { periods, pending } = await this.periods();
    const due = applyDue(periods, pending, now);
    if (!due.applied.length) return periods;
    await this.prisma.$transaction(async (db) => {
      await db.retentionSettings.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          ...due.periods,
          pending: due.pending,
        },
        update: {
          ...due.periods,
          pending: due.pending,
        },
      });
      await recordAudit(db, {
        action: 'retention.settings_applied',
        entityType: 'Retention',
        entityLabel: 'Retention periods',
        actor: null,
        before: periods,
        after: due.periods,
      });
    });
    counts.settingsApplied = due.applied;
    return due.periods;
  }

  /** Ids of finished, unheld tickets matching `extra`, oldest first. */
  private candidates(extra: Prisma.Sql, after: number) {
    return this.prisma.$queryRaw<{ id: number }[]>`
      SELECT t.id FROM "Ticket" t
      WHERE ${FINISHED} AND ${NOT_HELD} AND t.id > ${after} AND ${extra}
      ORDER BY t.id LIMIT ${BATCH}`;
  }

  private async anonymizeTickets(
    now: Date,
    periods: RetentionPeriods,
    counts: RetentionCounts,
  ) {
    const cutoff = daysAgo(now, periods.anonymizeAfterDays);
    const placeholder = await this.prisma.$transaction((db) =>
      formerUserId(db),
    );
    let after = 0;
    for (;;) {
      const batch = await this.candidates(
        Prisma.sql`t."anonymizedAt" IS NULL AND ${FINISHED_AT} < ${cutoff}`,
        after,
      );
      if (!batch.length) break;
      await this.prisma.$transaction(
        async (db) => {
          for (const { id } of batch)
            if (await anonymizeTicket(db, id, placeholder, now))
              counts.ticketsAnonymized++;
        },
        { timeout: 120_000 },
      );
      after = batch[batch.length - 1].id;
    }
  }

  private async deleteTickets(
    now: Date,
    days: number,
    counts: RetentionCounts,
  ) {
    const cutoff = daysAgo(now, days);
    let after = 0;
    for (;;) {
      const batch = await this.candidates(
        Prisma.sql`t."anonymizedAt" IS NOT NULL AND ${FINISHED_AT} < ${cutoff}`,
        after,
      );
      if (!batch.length) break;
      await this.prisma.$transaction(
        async (db) => {
          for (const { id } of batch)
            if (await deleteAnonymizedTicket(db, id)) counts.ticketsDeleted++;
        },
        { timeout: 120_000 },
      );
      after = batch[batch.length - 1].id;
    }
  }

  /** Files on tickets finished longer ago than the attachment period. */
  private async removeAttachments(
    now: Date,
    days: number,
    counts: RetentionCounts,
  ) {
    const cutoff = daysAgo(now, days);
    counts.attachmentsRemoved = await this.prisma.$executeRaw`
      UPDATE "Attachment" a SET "deletedAt" = ${now}, "retentionRemoved" = true
      FROM "Ticket" t
      WHERE a."deletedAt" IS NULL
        AND t.id = COALESCE(a."ticketId",
          (SELECT m2."ticketId" FROM "TicketMessage" m2 WHERE m2.id = a."messageId"),
          (SELECT n."ticketId" FROM "TicketInternalNote" n WHERE n.id = a."internalNoteId"))
        AND ${FINISHED} AND ${NOT_HELD} AND ${FINISHED_AT} < ${cutoff}`;
  }

  /**
   * Deletes stored files whose rows are marked removed (by people, by
   * retention or by anonymization). A failure is retried on the next run.
   */
  async purgeFiles(
    counts: Pick<RetentionCounts, 'filesDeleted' | 'fileFailures'>,
  ) {
    let after = 0;
    for (;;) {
      const files = await this.prisma.attachment.findMany({
        where: { deletedAt: { not: null }, purgedAt: null, id: { gt: after } },
        select: { id: true, storageKey: true },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (!files.length) break;
      const done: number[] = [];
      for (const file of files) {
        try {
          await this.storage.remove(file.storageKey);
          done.push(file.id);
        } catch {
          counts.fileFailures++;
        }
      }
      if (done.length)
        await this.prisma.attachment.updateMany({
          where: { id: { in: done } },
          data: { purgedAt: new Date() },
        });
      counts.filesDeleted += done.length;
      after = files[files.length - 1].id;
    }
  }

  /** Fixed periods for sign-in data, notifications and backup records. */
  private async cleanUp(now: Date, counts: RetentionCounts) {
    const db = this.prisma;
    const c = FIXED_CLEANUP;
    await db.mfaLoginChallenge.deleteMany({
      where: { expiresAt: { lt: daysAgo(now, c.mfaChallengeDays) } },
    });
    const refresh = await db.refreshToken.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: daysAgo(now, c.refreshTokenDays) } },
          { revokedAt: { lt: daysAgo(now, c.refreshTokenDays) } },
        ],
      },
    });
    const sessions = await db.userSession.deleteMany({
      where: {
        OR: [
          { revokedAt: { lt: daysAgo(now, c.sessionDays) } },
          { lastUsedAt: { lt: daysAgo(now, c.sessionDays) } },
        ],
      },
    });
    const tokens = await db.accountActionToken.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: daysAgo(now, c.accountTokenDays) } },
          { usedAt: { lt: daysAgo(now, c.accountTokenDays) } },
          { revokedAt: { lt: daysAgo(now, c.accountTokenDays) } },
        ],
      },
    });
    const notifications = await db.notification.deleteMany({
      where: {
        createdAt: { lt: daysAgo(now, c.notificationDays) },
        // Never one whose email is still waiting to go out.
        OR: [{ email: null }, { email: { status: { not: 'PENDING' } } }],
      },
    });
    const backups = await db.backupRun.deleteMany({
      where: {
        startedAt: { lt: daysAgo(now, c.backupRunDays) },
        status: { not: 'RUNNING' },
      },
    });
    counts.sessionsDeleted = sessions.count;
    counts.tokensDeleted = refresh.count + tokens.count;
    counts.notificationsDeleted = notifications.count;
    counts.backupRunsDeleted = backups.count;
  }

  private async deleteAssistantConversations(
    now: Date,
    days: number,
    counts: RetentionCounts,
  ) {
    const cutoff = daysAgo(now, days);
    await this.prisma.$transaction(async (db) => {
      await db.$executeRaw`
        UPDATE "AssistantConversation" c SET "summary" = NULL
        WHERE c."summary" IS NOT NULL AND c."createdAt" < ${cutoff}
          AND ${ASSISTANT_NOT_HELD}
          AND EXISTS (SELECT 1 FROM "AssistantMessage" m
            WHERE m."conversationId" = c.id AND m."createdAt" < ${cutoff}
              AND ${MESSAGE_NOT_HELD})`;
      counts.assistantMessagesDeleted = await db.$executeRaw`
        DELETE FROM "AssistantMessage" m USING "AssistantConversation" c
        WHERE m."conversationId" = c.id AND m."createdAt" < ${cutoff}
          AND ${ASSISTANT_NOT_HELD} AND ${MESSAGE_NOT_HELD}`;
      await db.$executeRaw`
        DELETE FROM "AssistantTicketDraft" d USING "AssistantConversation" c
        WHERE d."conversationId" = c.id AND d."createdAt" < ${cutoff}
          AND ${ASSISTANT_NOT_HELD} AND ${DRAFT_NOT_HELD}`;
      counts.assistantConversationsDeleted = await db.$executeRaw`
        DELETE FROM "AssistantConversation" c WHERE ${ASSISTANT_GONE(cutoff)}`;
      await db.$executeRaw`
        DELETE FROM "TicketKnowledgeSuggestionFeedback" f
        USING "TicketKnowledgeSuggestion" s
        JOIN "Ticket" t ON t.id = s."ticketId"
        WHERE s.id = f."suggestionId" AND f."updatedAt" < ${cutoff}
          AND ${NOT_HELD}
          AND NOT EXISTS (SELECT 1 FROM "LegalHold" h
            WHERE h."releasedAt" IS NULL AND h."userId" = f."userId")`;
    });
    await this.prisma.$transaction((db) => removeEmptyMissingArticles(db));
  }

  private async trimAudit(
    now: Date,
    periods: RetentionPeriods,
    counts: RetentionCounts,
  ) {
    await this.prisma.$transaction(
      async (db) => {
        await db.$executeRaw`SET LOCAL esd.audit_maintenance = 'retention'`;
        const security = await db.$executeRaw`
          DELETE FROM "AuditEvent" WHERE "scope" = 'SECURITY'
            AND "createdAt" < ${daysAgo(now, periods.auditSecurityDays)}`;
        const other = await db.$executeRaw`
          DELETE FROM "AuditEvent" WHERE "scope" <> 'SECURITY'
            AND "createdAt" < ${daysAgo(now, periods.auditBusinessDays)}`;
        counts.auditRowsDeleted = security + other;
        counts.auditIpsCleared = await db.$executeRaw`
          UPDATE "AuditEvent" SET "ipAddress" = NULL
          WHERE "ipAddress" IS NOT NULL
            AND "createdAt" < ${daysAgo(now, FIXED_CLEANUP.auditIpDays)}`;
      },
      { timeout: 120_000 },
    );
  }

  /** Accounts deactivated long enough; anyone with open work is skipped. */
  private async autoErase(now: Date, days: number, counts: RetentionCounts) {
    const due = await this.dueForErasure(now, days);
    const placeholder = await this.prisma.$transaction((db) =>
      formerUserId(db),
    );
    for (const user of due) {
      const files = await this.prisma.$transaction(
        async (db) => {
          await db.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
          if (await personOnHold(db, user.id)) return null;
          if ((await handoverWork(db, user.id)).blocked) return null;
          const result = await eraseUser(db, user.id, placeholder, now);
          await recordAudit(db, {
            action: 'user.erased',
            entityType: 'User',
            entityId: user.id,
            entityLabel: `Former user #${user.id}`,
            actor: null,
            details: {
              automatic: true,
              reason: `Deactivated more than ${days} days ago`,
              anonymizedTickets: result.anonymizedTickets,
              auditRowsRedacted: result.auditRowsRedacted,
            },
          });
          return result;
        },
        { timeout: 120_000 },
      );
      if (!files) {
        counts.accountsSkipped++;
        continue;
      }
      counts.accountsErased++;
      for (const key of files.exportFiles)
        await this.storage.remove(key).catch(() => undefined);
    }
    await this.purgeFiles({ filesDeleted: 0, fileFailures: 0 });
  }

  dueForErasure(now: Date, days: number) {
    return this.prisma.user.findMany({
      where: {
        status: 'INACTIVE',
        erasedAt: null,
        role: { not: 'SUPER_ADMIN' },
        deactivatedAt: { lt: daysAgo(now, days) },
        systemAccount: null,
      },
      select: { id: true, displayName: true },
      orderBy: { id: 'asc' },
      take: 500,
    });
  }

  /**
   * People automatic erasure would take but cannot yet: on legal hold or
   * still holding work. Shown on the admin home so someone hands it over.
   */
  async blockedErasures(now = new Date()) {
    const { periods } = await this.periods();
    if (periods.autoEraseInactiveAfterDays === null) return [];
    const due = await this.dueForErasure(
      now,
      periods.autoEraseInactiveAfterDays,
    );
    const blocked: {
      id: number;
      displayName: string;
      onHold: boolean;
      work: Awaited<ReturnType<typeof handoverWork>>['work'] | null;
    }[] = [];
    for (const user of due.slice(0, 50)) {
      const result = await this.prisma.$transaction(async (db) => ({
        onHold: await personOnHold(db, user.id),
        handover: await handoverWork(db, user.id),
      }));
      if (result.onHold || result.handover.blocked)
        blocked.push({
          ...user,
          onHold: result.onHold,
          work: result.handover.blocked ? result.handover.work : null,
        });
    }
    return blocked;
  }

  /** How many tickets a period would anonymize or delete on a given day. */
  async preview(periods: RetentionPeriods, on: Date) {
    const count = async (extra: Prisma.Sql) =>
      Number(
        (
          await this.prisma.$queryRaw<{ count: bigint }[]>`
            SELECT count(*) AS count FROM "Ticket" t
            WHERE ${FINISHED} AND ${NOT_HELD} AND ${extra}`
        )[0]?.count ?? 0,
      );
    const anonymize = await count(
      Prisma.sql`t."anonymizedAt" IS NULL AND ${FINISHED_AT} < ${daysAgo(on, periods.anonymizeAfterDays)}`,
    );
    const remove =
      periods.deleteAnonymizedAfterDays === null
        ? 0
        : await count(
            Prisma.sql`${FINISHED_AT} < ${daysAgo(on, periods.deleteAnonymizedAfterDays)}`,
          );
    const attachments = Number(
      (
        await this.prisma.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) AS count FROM "Attachment" a
          JOIN "Ticket" t ON t.id = COALESCE(a."ticketId",
            (SELECT m."ticketId" FROM "TicketMessage" m WHERE m.id = a."messageId"),
            (SELECT n."ticketId" FROM "TicketInternalNote" n WHERE n.id = a."internalNoteId"))
          WHERE a."deletedAt" IS NULL AND ${FINISHED} AND ${NOT_HELD}
            AND ${FINISHED_AT} < ${daysAgo(on, periods.attachmentDays)}`
      )[0]?.count ?? 0,
    );
    const assistantCutoff = daysAgo(on, periods.assistantConversationDays);
    const messages = Number(
      (
        await this.prisma.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) AS count FROM "AssistantMessage" m
          JOIN "AssistantConversation" c ON c.id = m."conversationId"
          WHERE m."createdAt" < ${assistantCutoff} AND ${ASSISTANT_NOT_HELD}
            AND ${MESSAGE_NOT_HELD}`
      )[0]?.count ?? 0,
    );
    const conversations = Number(
      (
        await this.prisma.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) AS count FROM "AssistantConversation" c
          WHERE ${ASSISTANT_GONE(assistantCutoff)}`
      )[0]?.count ?? 0,
    );
    return {
      on,
      ticketsAnonymized: anonymize,
      ticketsDeleted: remove,
      attachmentsRemoved: attachments,
      assistantMessagesDeleted: messages,
      assistantConversationsDeleted: conversations,
    };
  }
}
