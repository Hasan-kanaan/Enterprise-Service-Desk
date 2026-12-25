import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { notify } from '../notifications/notification-events';
import type { Prisma } from '../../generated/prisma/client';
import {
  autoCloseAfterMs,
  autoCloseAt,
  autoCloseWarningLeadMs,
  waitingAutoCloseAfterMs,
  waitingAutoCloseAt,
  waitingCloseWarningLeadMs,
} from './auto-close.config';
import {
  TICKET_REMINDER_BATCH_SIZE,
  TICKET_REMINDER_MAX_BATCHES,
  TICKET_REMINDER_TRANSACTION_TIMEOUT_MS,
  waitingReminderIntervalMs,
  waitingReminderMax,
} from './ticket-reminders.config';

type Candidate = { id: number; requesterId: number };
type ClosingCandidate = Candidate & {
  status: string;
  resolvedAt: Date | null;
  waitingSince: Date | null;
  closingNotBefore: Date | null;
};
const transactionOptions = { timeout: TICKET_REMINDER_TRANSACTION_TIMEOUT_MS };

/**
 * Creates time-based requester notifications. Each
 * candidate ticket row is locked (SKIP LOCKED) while its notification is
 * created and recorded, so concurrent sweeps on several instances never send
 * the same one twice.
 */
@Injectable()
export class TicketRemindersService {
  constructor(private readonly prisma: PrismaService) {}

  async runSweep(now: Date) {
    if (!Number.isFinite(now.getTime())) throw new Error('Invalid sweep time');
    return {
      warnings:
        (await this.drain(() => this.autoCloseWarnings(now))) +
        (await this.drain(() => this.waitingCloseWarnings(now))),
      reminders: await this.drain(() => this.waitingReminders(now)),
    };
  }

  /** Runs small batches until one comes back short, so a backlog drains. */
  private async drain(batch: () => Promise<number>) {
    let total = 0;
    for (let n = 0; n < TICKET_REMINDER_MAX_BATCHES; n++) {
      const handled = await batch();
      total += handled;
      if (handled < TICKET_REMINDER_BATCH_SIZE) break;
    }
    return total;
  }

  private autoCloseWarnings(now: Date) {
    const leadMs = autoCloseWarningLeadMs();
    const warnFrom = new Date(now.getTime() - (autoCloseAfterMs() - leadMs));
    const closesBy = new Date(now.getTime() + leadMs);
    return this.prisma.$transaction(async (db) => {
      const tickets = await db.$queryRaw<ClosingCandidate[]>`
        SELECT id, "requesterId", status, "resolvedAt", "waitingSince", "closingNotBefore"
        FROM "Ticket"
        WHERE status = 'RESOLVED'
          AND "resolvedAt" <= ${warnFrom}
          AND "closingWarnedAt" IS NULL
          AND ("closingNotBefore" IS NULL OR "closingNotBefore" <= ${closesBy})
        ORDER BY "resolvedAt" ASC
        LIMIT ${TICKET_REMINDER_BATCH_SIZE}
        FOR UPDATE SKIP LOCKED`;
      for (const ticket of tickets)
        await this.warn(
          db,
          ticket,
          'AUTO_CLOSE_WARNING',
          autoCloseAt(ticket, now),
          now,
        );
      return tickets.length;
    }, transactionOptions);
  }

  private waitingCloseWarnings(now: Date) {
    if (waitingAutoCloseAfterMs() <= 0) return Promise.resolve(0);
    const leadMs = waitingCloseWarningLeadMs();
    const warnFrom = new Date(
      now.getTime() - (waitingAutoCloseAfterMs() - leadMs),
    );
    const closesBy = new Date(now.getTime() + leadMs);
    return this.prisma.$transaction(async (db) => {
      const tickets = await db.$queryRaw<ClosingCandidate[]>`
        SELECT id, "requesterId", status, "resolvedAt", "waitingSince", "closingNotBefore"
        FROM "Ticket"
        WHERE status = 'WAITING_FOR_EMPLOYEE'
          AND "waitingSince" <= ${warnFrom}
          AND "closingWarnedAt" IS NULL
          AND ("closingNotBefore" IS NULL OR "closingNotBefore" <= ${closesBy})
        ORDER BY "waitingSince" ASC, id ASC
        LIMIT ${TICKET_REMINDER_BATCH_SIZE}
        FOR UPDATE SKIP LOCKED`;
      for (const ticket of tickets)
        await this.warn(
          db,
          ticket,
          'WAITING_CLOSE_WARNING',
          waitingAutoCloseAt(ticket, now),
          now,
        );
      return tickets.length;
    }, transactionOptions);
  }

  private async warn(
    db: Prisma.TransactionClient,
    ticket: ClosingCandidate,
    type: 'AUTO_CLOSE_WARNING' | 'WAITING_CLOSE_WARNING',
    closesAt: Date | null,
    now: Date,
  ) {
    await notify(db, [ticket.requesterId], {
      type,
      actorUserId: null,
      ticketId: ticket.id,
    });
    await db.$executeRaw`
      UPDATE "Ticket"
      SET "closingWarnedAt" = ${now}, "closingNotBefore" = ${closesAt}
      WHERE id = ${ticket.id}`;
  }

  private waitingReminders(now: Date) {
    if (waitingReminderMax() === 0) return Promise.resolve(0);
    const intervalSeconds = waitingReminderIntervalMs() / 1000;
    return this.prisma.$transaction(async (db) => {
      // Reminder n (1-based) is due n intervals after the ticket started waiting.
      const tickets = await db.$queryRaw<Candidate[]>`
        SELECT t.id, t."requesterId" FROM "Ticket" t
        JOIN "User" u ON u.id = t."requesterId" AND u.status = 'ACTIVE'
        CROSS JOIN LATERAL (
          SELECT count(*)::int AS sent FROM "Notification" n
          WHERE n."ticketId" = t.id
            AND n.type = 'WAITING_REMINDER'
            AND n."createdAt" >= t."waitingSince") r
        WHERE t.status = 'WAITING_FOR_EMPLOYEE'
          AND t."waitingSince" IS NOT NULL
          AND r.sent < ${waitingReminderMax()}::int
          AND t."waitingSince"
            + make_interval(secs => ${intervalSeconds}::double precision * (r.sent + 1))
            <= ${now}
        ORDER BY t."waitingSince" ASC
        LIMIT ${TICKET_REMINDER_BATCH_SIZE}
        FOR UPDATE OF t SKIP LOCKED`;
      for (const ticket of tickets)
        await notify(db, [ticket.requesterId], {
          type: 'WAITING_REMINDER',
          actorUserId: null,
          ticketId: ticket.id,
        });
      return tickets.length;
    }, transactionOptions);
  }
}
