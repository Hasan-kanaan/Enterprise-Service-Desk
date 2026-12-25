import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { notify } from '../notifications/notification-events';
import { runtimeSettings } from '../settings/runtime-settings';
import { canApprove } from './approval-rules';
import {
  TICKET_REMINDER_BATCH_SIZE,
  TICKET_REMINDER_MAX_BATCHES,
  TICKET_REMINDER_TRANSACTION_TIMEOUT_MS,
} from '../tickets/ticket-reminders.config';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const transactionOptions = { timeout: TICKET_REMINDER_TRANSACTION_TIMEOUT_MS };

type Candidate = {
  id: number;
  approvalId: number;
  userId: number;
  ticketId: number;
  requesterId: number;
};

/**
 * Keeps pending approvals moving. Each undecided approver is reminded every
 * `approvalReminderHours`, at most `approvalReminderMax` times. After
 * `approvalEscalationDays` (straight away if they were deactivated), their
 * primary line manager is asked too, with their own reminders and clock, so
 * a stuck request climbs the chain. When nobody is above, the requester is
 * told once that it is still waiting.
 *
 * Candidates lock their ticket (SKIP LOCKED), the same lock a decision takes,
 * so a sweep never races a decision or another sweep.
 */
@Injectable()
export class ApprovalRemindersService {
  constructor(private readonly prisma: PrismaService) {}

  async runSweep(now: Date) {
    if (!Number.isFinite(now.getTime())) throw new Error('Invalid sweep time');
    const approvalReminders = await this.drain(() => this.remindStep(now));
    const approvalEscalations = await this.drain(() => this.escalateStep(now));
    const questionReminders = await this.drain(() =>
      this.questionReminderStep(now),
    );
    return { approvalReminders, approvalEscalations, questionReminders };
  }

  private async drain(batch: () => Promise<number>) {
    let total = 0;
    for (let n = 0; n < TICKET_REMINDER_MAX_BATCHES; n++) {
      const handled = await batch();
      total += handled;
      if (handled < TICKET_REMINDER_BATCH_SIZE) break;
    }
    return total;
  }

  private remindStep(now: Date) {
    const settings = runtimeSettings();
    if (settings.approvalReminderMax <= 0) return Promise.resolve(0);
    const due = new Date(
      now.getTime() - settings.approvalReminderHours * HOUR_MS,
    );
    return this.prisma.$transaction(async (db) => {
      const rows = await db.$queryRaw<Candidate[]>`
        SELECT a.id, a."approvalId", a."userId", p."ticketId", t."requesterId"
        FROM "TicketApprover" a
        JOIN "TicketApproval" p ON p.id = a."approvalId" AND p.state = 'PENDING'
        JOIN "Ticket" t ON t.id = p."ticketId"
        JOIN "User" u ON u.id = a."userId"
        WHERE a.decision IS NULL AND a."escalatedAt" IS NULL
          AND u.status = 'ACTIVE'
          AND a."remindersSent" < ${settings.approvalReminderMax}
          AND COALESCE(a."lastRemindedAt", a."clockStartedAt", a."askedAt") <= ${due}
          AND NOT EXISTS (SELECT 1 FROM "TicketApprovalQuestion" q
            WHERE q."approverId" = a.id AND q."answeredAt" IS NULL AND q."closedAt" IS NULL)
        ORDER BY a.id
        LIMIT ${TICKET_REMINDER_BATCH_SIZE}
        FOR UPDATE OF t, a SKIP LOCKED`;
      for (const row of rows) {
        await db.ticketApprover.update({
          where: { id: row.id },
          data: { remindersSent: { increment: 1 }, lastRemindedAt: now },
        });
        await notify(db, [row.userId], {
          type: 'APPROVAL_REMINDER',
          actorUserId: null,
          ticketId: row.ticketId,
        });
      }
      return rows.length;
    }, transactionOptions);
  }

  /**
   * Reminds the requester of an unanswered question, on the same timings as
   * "waiting for your reply". Never cancels: the approver can still decide.
   */
  private questionReminderStep(now: Date) {
    const settings = runtimeSettings();
    if (settings.waitingReminderMax <= 0) return Promise.resolve(0);
    const due = new Date(
      now.getTime() - settings.waitingReminderAfterHours * HOUR_MS,
    );
    return this.prisma.$transaction(async (db) => {
      const rows = await db.$queryRaw<
        { id: number; ticketId: number; requesterId: number }[]
      >`
        SELECT q.id, p."ticketId", t."requesterId"
        FROM "TicketApprovalQuestion" q
        JOIN "TicketApproval" p ON p.id = q."approvalId" AND p.state = 'PENDING'
        JOIN "Ticket" t ON t.id = p."ticketId"
        WHERE q."answeredAt" IS NULL AND q."closedAt" IS NULL
          AND q."remindersSent" < ${settings.waitingReminderMax}
          AND COALESCE(q."lastRemindedAt", q."askedAt") <= ${due}
        ORDER BY q.id
        LIMIT ${TICKET_REMINDER_BATCH_SIZE}
        FOR UPDATE OF t, q SKIP LOCKED`;
      for (const row of rows) {
        await db.ticketApprovalQuestion.update({
          where: { id: row.id },
          data: { remindersSent: { increment: 1 }, lastRemindedAt: now },
        });
        await notify(db, [row.requesterId], {
          type: 'APPROVAL_QUESTION_REMINDER',
          actorUserId: null,
          ticketId: row.ticketId,
        });
      }
      return rows.length;
    }, transactionOptions);
  }

  private escalateStep(now: Date) {
    const due = new Date(
      now.getTime() - runtimeSettings().approvalEscalationDays * DAY_MS,
    );
    return this.prisma.$transaction(async (db) => {
      const rows = await db.$queryRaw<Candidate[]>`
        SELECT a.id, a."approvalId", a."userId", p."ticketId", t."requesterId"
        FROM "TicketApprover" a
        JOIN "TicketApproval" p ON p.id = a."approvalId" AND p.state = 'PENDING'
        JOIN "Ticket" t ON t.id = p."ticketId"
        JOIN "User" u ON u.id = a."userId"
        WHERE a.decision IS NULL AND a."escalatedAt" IS NULL
          AND (u.status <> 'ACTIVE' OR u."activatedAt" IS NULL
            OR (COALESCE(a."clockStartedAt", a."askedAt") <= ${due}
              AND NOT EXISTS (SELECT 1 FROM "TicketApprovalQuestion" q
                WHERE q."approverId" = a.id AND q."answeredAt" IS NULL AND q."closedAt" IS NULL)))
        ORDER BY a.id
        LIMIT ${TICKET_REMINDER_BATCH_SIZE}
        FOR UPDATE OF t, a SKIP LOCKED`;
      for (const row of rows) await this.escalate(db, row, now);
      return rows.length;
    }, transactionOptions);
  }

  private async escalate(
    db: Prisma.TransactionClient,
    row: Candidate,
    now: Date,
  ) {
    const next = await db.userLineManager.findFirst({
      where: { userId: row.userId, type: 'PRIMARY' },
      select: {
        manager: { select: { id: true, status: true, activatedAt: true } },
      },
    });
    const alreadyAsked = next
      ? await db.ticketApprover.findUnique({
          where: {
            approvalId_userId: {
              approvalId: row.approvalId,
              userId: next.manager.id,
            },
          },
          select: { id: true },
        })
      : null;
    if (alreadyAsked) {
      // The person above is already on this request (or the chain loops).
      await db.ticketApprover.update({
        where: { id: row.id },
        data: { escalatedAt: now },
      });
      return;
    }
    if (!canApprove(next?.manager, row.requesterId)) {
      // Top of the chain: tell the requester once per request.
      const told = await db.ticketApprover.count({
        where: { approvalId: row.approvalId, chainEnded: true },
      });
      await db.ticketApprover.update({
        where: { id: row.id },
        data: { escalatedAt: now, chainEnded: true },
      });
      if (!told)
        await notify(db, [row.requesterId], {
          type: 'APPROVAL_STILL_WAITING',
          actorUserId: null,
          ticketId: row.ticketId,
        });
      return;
    }
    await db.ticketApprover.update({
      where: { id: row.id },
      data: { escalatedAt: now },
    });
    await db.ticketApprover.create({
      data: {
        approvalId: row.approvalId,
        userId: next.manager.id,
        slot: 'ESCALATION',
        escalatedFromId: row.id,
        askedAt: now,
      },
    });
    await notify(db, [next.manager.id], {
      type: 'APPROVAL_ESCALATED',
      actorUserId: null,
      ticketId: row.ticketId,
    });
  }
}
