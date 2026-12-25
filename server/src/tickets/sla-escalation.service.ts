import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { notifyAllTeams } from '../notifications/notification-events';
import {
  TICKET_REMINDER_BATCH_SIZE,
  TICKET_REMINDER_MAX_BATCHES,
  TICKET_REMINDER_TRANSACTION_TIMEOUT_MS,
} from './ticket-reminders.config';

type Candidate = {
  id: number;
  dueAt: Date;
};

const transactionOptions = { timeout: TICKET_REMINDER_TRANSACTION_TIMEOUT_MS };

@Injectable()
export class SlaEscalationService {
  constructor(private readonly prisma: PrismaService) {}

  async runSweep(now: Date) {
    if (!Number.isFinite(now.getTime())) throw new Error('Invalid sweep time');
    let escalations = 0;
    for (let n = 0; n < TICKET_REMINDER_MAX_BATCHES; n++) {
      const handled = await this.escalate(now);
      escalations += handled;
      if (handled < TICKET_REMINDER_BATCH_SIZE) break;
    }
    return { escalations };
  }

  private escalate(now: Date) {
    return this.prisma.$transaction(async (db) => {
      const tickets = await db.$queryRaw<Candidate[]>`
        SELECT t.id, t."currentDueAt" AS "dueAt"
        FROM "Ticket" t
        WHERE t."currentDueAt" < ${now}
          AND NOT EXISTS (
            SELECT 1 FROM "TicketSlaEscalation" e
            WHERE e."ticketId" = t.id
              AND e."createdAt" >= t."currentDueAt")
        ORDER BY t."currentDueAt" ASC, t.id ASC
        LIMIT ${TICKET_REMINDER_BATCH_SIZE}
        FOR UPDATE OF t SKIP LOCKED`;
      for (const ticket of tickets) {
        await db.ticketSlaEscalation.create({
          data: { ticketId: ticket.id, dueAt: ticket.dueAt, createdAt: now },
        });
        await notifyAllTeams(db, {
          type: 'SLA_BREACHED',
          actorUserId: null,
          ticketId: ticket.id,
        });
      }
      return tickets.length;
    }, transactionOptions);
  }
}
