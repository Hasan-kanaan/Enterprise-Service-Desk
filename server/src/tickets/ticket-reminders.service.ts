import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { notify } from '../notifications/notification-events';
import { AUTO_CLOSE_AFTER_MS } from './auto-close.config';
import {
  AUTO_CLOSE_WARNING_LEAD_MS,
  TICKET_REMINDER_BATCH_SIZE,
  TICKET_REMINDER_MAX_BATCHES,
  TICKET_REMINDER_TRANSACTION_TIMEOUT_MS,
  WAITING_REMINDER_INTERVAL_MS,
  WAITING_REMINDER_MAX,
} from './ticket-reminders.config';

type Candidate = { id: number; requesterId: number };
const transactionOptions = { timeout: TICKET_REMINDER_TRANSACTION_TIMEOUT_MS };

/**
 * Creates time-based requester notifications. Only active requesters are
 * selected, so every candidate produces a notification and batches always
 * make progress. Each candidate ticket row is locked (SKIP LOCKED) while its
 * notification is created, and the "already sent" checks read the
 * Notification table, so concurrent sweeps on several instances never send
 * the same reminder twice.
 */
@Injectable()
export class TicketRemindersService {
  constructor(private readonly prisma: PrismaService) {}

  async runSweep(now: Date) {
    if (!Number.isFinite(now.getTime())) throw new Error('Invalid sweep time');
    return {
      warnings: await this.drain(() => this.autoCloseWarnings(now)),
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
    // Resolved long enough to be inside the warning window, not yet closed.
    const warnFrom = new Date(
      now.getTime() - (AUTO_CLOSE_AFTER_MS - AUTO_CLOSE_WARNING_LEAD_MS),
    );
    const closeAt = new Date(now.getTime() - AUTO_CLOSE_AFTER_MS);
    return this.prisma.$transaction(async (db) => {
      const tickets = await db.$queryRaw<Candidate[]>`
        SELECT t.id, t."requesterId" FROM "Ticket" t
        JOIN "User" u ON u.id = t."requesterId" AND u.status = 'ACTIVE'
        WHERE t.status = 'RESOLVED'
          AND t."resolvedAt" <= ${warnFrom}
          AND t."resolvedAt" > ${closeAt}
          AND NOT EXISTS (
            SELECT 1 FROM "Notification" n
            WHERE n."ticketId" = t.id
              AND n.type = 'AUTO_CLOSE_WARNING'
              AND n."createdAt" >= t."resolvedAt")
        ORDER BY t."resolvedAt" ASC
        LIMIT ${TICKET_REMINDER_BATCH_SIZE}
        FOR UPDATE OF t SKIP LOCKED`;
      for (const ticket of tickets)
        await notify(db, [ticket.requesterId], {
          type: 'AUTO_CLOSE_WARNING',
          actorUserId: null,
          ticketId: ticket.id,
        });
      return tickets.length;
    }, transactionOptions);
  }

  private waitingReminders(now: Date) {
    if (WAITING_REMINDER_MAX === 0) return Promise.resolve(0);
    const intervalSeconds = WAITING_REMINDER_INTERVAL_MS / 1000;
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
          AND r.sent < ${WAITING_REMINDER_MAX}::int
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
