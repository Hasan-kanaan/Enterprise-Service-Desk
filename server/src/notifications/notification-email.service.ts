import { ticketReadWhere } from '../tickets/ticket-access';
import { describeFilters } from '../privacy/exports/data-export.filters';
import { Injectable, Logger } from '@nestjs/common';
import { MailProvider, mailConfig } from '../auth/mail.provider';
import { PrismaService } from '../prisma/prisma.service';
import {
  NOTIFICATION_EMAIL_BATCH_SIZE,
  NOTIFICATION_EMAIL_LEASE_MS,
  NOTIFICATION_EMAIL_MAX_ATTEMPTS,
  NOTIFICATION_EMAIL_PURGE_BATCH_SIZE,
  NOTIFICATION_EMAIL_RETENTION_MS,
  NOTIFICATION_EMAIL_RETRY_DELAYS_MS,
} from './notification-email.config';
import { notificationEmail } from './notification-email.templates';
import { apiPublicUrl } from './notification-email.config';
import { autoCloseAt, waitingAutoCloseAt } from '../tickets/auto-close.config';
import type {
  NotificationType,
  TicketStatus,
} from '../../generated/prisma/client';

type TicketState = {
  status: TicketStatus;
  resolvedAt: Date | null;
  waitingSince: Date | null;
  closingWarnedAt: Date | null;
  closingNotBefore: Date | null;
  currentDueAt: Date | null;
  mergedIntoId: number | null;
} | null;

/** Notices for approvers (and to the approvers of a later decline). */
function readsThroughApproval(type: NotificationType) {
  return type.startsWith('APPROVAL_') || type === 'APPROVED_TICKET_DECLINED';
}

/** Time-sensitive emails are pointless once the ticket has moved on. */
function stillRelevant(
  n: { type: NotificationType; ticket: TicketState },
  now: Date,
) {
  // Someone replied, resolved it or it waits on the requester: no longer late.
  if (n.type === 'SLA_BREACHED')
    return !!n.ticket?.currentDueAt && n.ticket.currentDueAt <= now;
  if (n.type === 'AUTO_CLOSE_WARNING')
    return n.ticket?.status === 'RESOLVED' && !!n.ticket.closingWarnedAt;
  if (n.type === 'WAITING_CLOSE_WARNING')
    return (
      n.ticket?.status === 'WAITING_FOR_EMPLOYEE' && !!n.ticket.closingWarnedAt
    );
  if (n.type === 'WAITING_REMINDER' || n.type === 'WAITING_FOR_EMPLOYEE')
    return n.ticket?.status === 'WAITING_FOR_EMPLOYEE';
  if (n.type === 'CLOSED_NO_RESPONSE' || n.type === 'CLOSED_AUTOMATICALLY')
    return n.ticket?.status === 'CLOSED';
  if (n.type === 'TICKET_MERGED') return !!n.ticket?.mergedIntoId;
  if (n.type === 'TICKET_UNMERGED') return !n.ticket?.mergedIntoId;
  // Asking for a decision is pointless once the request was decided.
  if (
    n.type === 'APPROVAL_REQUESTED' ||
    n.type === 'APPROVAL_REMINDER' ||
    n.type === 'APPROVAL_ESCALATED' ||
    n.type === 'APPROVAL_STILL_WAITING' ||
    n.type === 'APPROVAL_QUESTION' ||
    n.type === 'APPROVAL_QUESTION_REMINDER' ||
    n.type === 'APPROVAL_ANSWERED'
  )
    return n.ticket?.status === 'PENDING_APPROVAL';
  return true;
}

function closesInHours(ticket: TicketState, now: Date) {
  const closesAt =
    ticket && (autoCloseAt(ticket, now) ?? waitingAutoCloseAt(ticket, now));
  if (!closesAt) return null;
  const remaining = closesAt.getTime() - now.getTime();
  return remaining > 0 ? Math.max(1, Math.round(remaining / 3_600_000)) : null;
}
import { createUnsubscribeToken } from './notification-unsubscribe';
import { ALWAYS_EMAILED_TYPES } from './notification-events';

type Outcome = 'sent' | 'skipped' | 'retry' | 'failed';

/**
 * Drains the NotificationEmail outbox. Rows are claimed with a lease so
 * several server instances can run this concurrently; delivery is
 * at-least-once if a worker dies between sending and recording the result.
 */
@Injectable()
export class NotificationEmailService {
  private readonly logger = new Logger(NotificationEmailService.name);
  private readonly appUrl = mailConfig().url;
  private readonly apiUrl = apiPublicUrl();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailProvider,
  ) {}

  async runBatch(now = new Date()) {
    const claimed = await this.claim(now);
    const totals: Record<Outcome, number> = {
      sent: 0,
      skipped: 0,
      retry: 0,
      failed: 0,
    };
    for (const id of claimed) totals[await this.deliver(id, now)]++;
    return totals;
  }

  /** Deletes finished rows past retention, in bounded batches. */
  async purgeFinished(now = new Date()) {
    const cutoff = new Date(now.getTime() - NOTIFICATION_EMAIL_RETENTION_MS);
    let deleted = 0;
    for (;;) {
      const count = await this.prisma.$executeRaw`
        DELETE FROM "NotificationEmail" WHERE id IN (
          SELECT id FROM "NotificationEmail"
          WHERE status <> 'PENDING' AND "createdAt" < ${cutoff}
          LIMIT ${NOTIFICATION_EMAIL_PURGE_BATCH_SIZE})`;
      deleted += count;
      if (count < NOTIFICATION_EMAIL_PURGE_BATCH_SIZE) return deleted;
    }
  }

  private claim(now: Date) {
    return this.prisma.$transaction(async (db) => {
      const rows = await db.$queryRaw<{ id: number }[]>`
        SELECT id FROM "NotificationEmail"
        WHERE status = 'PENDING' AND "nextAttemptAt" <= ${now}
        ORDER BY "nextAttemptAt" ASC, id ASC
        LIMIT ${NOTIFICATION_EMAIL_BATCH_SIZE}
        FOR UPDATE SKIP LOCKED`;
      const ids = rows.map((row) => row.id);
      if (ids.length)
        await db.notificationEmail.updateMany({
          where: { id: { in: ids } },
          data: {
            attempts: { increment: 1 },
            nextAttemptAt: new Date(
              now.getTime() + NOTIFICATION_EMAIL_LEASE_MS,
            ),
          },
        });
      return ids;
    });
  }

  private async deliver(id: number, now: Date): Promise<Outcome> {
    const row = await this.prisma.notificationEmail.findUnique({
      where: { id },
      select: {
        attempts: true,
        status: true,
        notification: {
          select: {
            type: true,
            ticketId: true,
            subtaskId: true,
            readAt: true,
            watching: true,
            ticket: {
              select: {
                status: true,
                resolvedAt: true,
                waitingSince: true,
                closingWarnedAt: true,
                closingNotBefore: true,
                currentDueAt: true,
                mergedIntoId: true,
                workCycles: {
                  orderBy: { sequenceNumber: 'desc' },
                  take: 1,
                  select: { declineCategory: true, declineSource: true },
                },
              },
            },
            actorUserId: true,
            subjectUserId: true,
            actor: { select: { displayName: true } },
            subject: { select: { displayName: true } },
            dataExport: {
              select: {
                createdAt: true,
                format: true,
                ticketCount: true,
                reason: true,
                filters: true,
              },
            },
            recipient: {
              select: {
                id: true,
                email: true,
                role: true,
                status: true,
                activatedAt: true,
              },
            },
          },
        },
      },
    });
    if (!row || row.status !== 'PENDING') return 'skipped';
    const { notification } = row;
    const { recipient } = notification;
    const preference = await this.prisma.notificationPreference.findUnique({
      where: {
        userId_type: { userId: recipient.id, type: notification.type },
      },
      select: { email: true },
    });
    const always = ALWAYS_EMAILED_TYPES.includes(notification.type);
    // Someone who can no longer read the ticket (an unfollowed watcher, a
    // changed role) gets no email about it. Approvers read through the
    // approval record instead, so approval notices skip this check.
    const readable =
      notification.ticketId === null ||
      readsThroughApproval(notification.type) ||
      (await this.prisma.ticket.count({
        where: {
          AND: [
            { id: notification.ticketId },
            ticketReadWhere({ id: recipient.id, role: recipient.role }),
          ],
        },
      })) > 0;
    const watcherGone =
      notification.type === 'REQUEST_WATCHER_ADDED' &&
      (notification.ticketId === null ||
        notification.subjectUserId === null ||
        (await this.prisma.ticketWatcher.count({
          where: {
            ticketId: notification.ticketId,
            userId: notification.subjectUserId,
          },
        })) === 0);
    if (
      !readable ||
      watcherGone ||
      (!always && notification.readAt) ||
      stillRelevant(notification, now) === false ||
      recipient.status !== 'ACTIVE' ||
      !recipient.activatedAt ||
      (!always && preference?.email === false)
    ) {
      await this.finish(id, { status: 'SKIPPED' });
      return 'skipped';
    }

    const { subject, content, headers } = notificationEmail(
      {
        type: notification.type,
        ticketId: notification.ticketId,
        subtaskId: notification.subtaskId,
        actorName: notification.actor?.displayName ?? null,
        subjectName: notification.subject?.displayName ?? null,
        selfAdded:
          notification.actorUserId !== null &&
          notification.actorUserId === notification.subjectUserId,
        closesInHours: closesInHours(notification.ticket, now),
        watching: notification.watching,
        declineCategory:
          notification.ticket?.workCycles[0]?.declineCategory ?? null,
        declineSource:
          notification.ticket?.workCycles[0]?.declineSource ?? null,
        dataExport: notification.dataExport
          ? {
              ...notification.dataExport,
              filters: await describeFilters(
                this.prisma,
                notification.dataExport.filters,
              ),
            }
          : null,
      },
      recipient.role,
      {
        app: this.appUrl,
        api: this.apiUrl,
        unsubscribeToken: createUnsubscribeToken({
          userId: recipient.id,
          type: notification.type,
        }),
      },
    );
    try {
      await this.mail.sendNotification(
        recipient.email,
        subject,
        content,
        headers,
      );
    } catch (error) {
      const reason =
        error instanceof Error ? error.name : 'Unknown delivery error';
      if (row.attempts >= NOTIFICATION_EMAIL_MAX_ATTEMPTS) {
        await this.finish(id, { status: 'FAILED', lastError: reason });
        this.logger.error(`Notification email ${id} failed permanently`);
        return 'failed';
      }
      const wait = NOTIFICATION_EMAIL_RETRY_DELAYS_MS[row.attempts - 1];
      await this.finish(id, {
        lastError: reason,
        nextAttemptAt: new Date(now.getTime() + wait),
      });
      this.logger.warn(`Notification email ${id} failed; will retry`);
      return 'retry';
    }
    await this.finish(id, { status: 'SENT', sentAt: new Date() });
    return 'sent';
  }

  private finish(
    id: number,
    data: {
      status?: 'SENT' | 'SKIPPED' | 'FAILED';
      sentAt?: Date;
      lastError?: string;
      nextAttemptAt?: Date;
    },
  ) {
    return this.prisma.notificationEmail.updateMany({
      where: { id, status: 'PENDING' },
      data: { ...data, lastError: data.lastError?.slice(0, 200) },
    });
  }
}
