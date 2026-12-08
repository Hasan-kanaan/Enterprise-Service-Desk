import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { notify } from '../notifications/notification-events';
import { runtimeSettings } from '../settings/runtime-settings';
import {
  TICKET_REMINDER_BATCH_SIZE,
  TICKET_REMINDER_MAX_BATCHES,
  TICKET_REMINDER_TRANSACTION_TIMEOUT_MS,
} from './ticket-reminders.config';

type Candidate = {
  id: number;
  dueAt: Date;
  /** Active lead of the ticket's (unarchived) team. */
  leadId: number | null;
  /** The responsible manager, else the team's manager; active only. */
  managerId: number | null;
};

const HOUR_MS = 60 * 60 * 1000;
const transactionOptions = { timeout: TICKET_REMINDER_TRANSACTION_TIMEOUT_MS };

/**
 * Escalates missed response targets. When a ticket's current deadline
 * (first response, then resolution) passes, its team lead is told; if it is
 * still overdue `slaManagerEscalationHours` later, its manager is told too.
 * A team with no active lead goes straight to the manager.
 *
 * Every candidate gets a TicketSlaEscalation row, recipient or not, so
 * batches always make progress, and a step counts for the current deadline
 * only when taken at or after it: a reopen or priority change that sets a new
 * deadline escalates again when that one is missed. Candidate rows are locked
 * (SKIP LOCKED), so concurrent sweeps never escalate the same step twice.
 * Waiting and finished tickets have no current deadline and are never chosen.
 */
@Injectable()
export class SlaEscalationService {
  constructor(private readonly prisma: PrismaService) {}

  async runSweep(now: Date) {
    if (!Number.isFinite(now.getTime())) throw new Error('Invalid sweep time');
    const leads = await this.drain(() => this.teamLeadStep(now));
    const managers = await this.drain(() => this.managerStep(now));
    return { leads, managers };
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

  private teamLeadStep(now: Date) {
    return this.prisma.$transaction(async (db) => {
      const tickets = await db.$queryRaw<Candidate[]>`
        SELECT t.id, t."currentDueAt" AS "dueAt",
          lead.id AS "leadId", COALESCE(owner.id, head.id) AS "managerId"
        FROM "Ticket" t
        LEFT JOIN "Team" team
          ON team.id = t."assignedTeamId" AND team."archivedAt" IS NULL
        LEFT JOIN "User" lead
          ON lead.id = team."teamLeadId" AND lead.status = 'ACTIVE'
        LEFT JOIN "User" owner
          ON owner.id = t."assignedManagerId" AND owner.status = 'ACTIVE'
        LEFT JOIN "TeamManager" tm ON tm."teamId" = team.id
        LEFT JOIN "User" head
          ON head.id = tm."managerId" AND head.status = 'ACTIVE'
        WHERE t."currentDueAt" < ${now}
          AND NOT EXISTS (
            SELECT 1 FROM "TicketSlaEscalation" e
            WHERE e."ticketId" = t.id
              AND e.level = 'TEAM_LEAD'
              AND e."createdAt" >= t."currentDueAt")
        ORDER BY t."currentDueAt" ASC, t.id ASC
        LIMIT ${TICKET_REMINDER_BATCH_SIZE}
        FOR UPDATE OF t SKIP LOCKED`;
      for (const ticket of tickets) {
        const direct = ticket.leadId === null;
        await db.ticketSlaEscalation.createMany({
          data: [
            { ticketId: ticket.id, level: 'TEAM_LEAD' as const },
            ...(direct
              ? [{ ticketId: ticket.id, level: 'MANAGER' as const }]
              : []),
          ].map((step) => ({ ...step, dueAt: ticket.dueAt, createdAt: now })),
        });
        await notify(db, [direct ? ticket.managerId : ticket.leadId], {
          type: direct ? 'SLA_ESCALATED' : 'SLA_BREACHED',
          actorUserId: null,
          ticketId: ticket.id,
        });
      }
      return tickets.length;
    }, transactionOptions);
  }

  private managerStep(now: Date) {
    const ledBefore = new Date(
      now.getTime() - runtimeSettings().slaManagerEscalationHours * HOUR_MS,
    );
    return this.prisma.$transaction(async (db) => {
      const tickets = await db.$queryRaw<Candidate[]>`
        SELECT t.id, t."currentDueAt" AS "dueAt",
          NULL::int AS "leadId", COALESCE(owner.id, head.id) AS "managerId"
        FROM "Ticket" t
        LEFT JOIN "Team" team
          ON team.id = t."assignedTeamId" AND team."archivedAt" IS NULL
        LEFT JOIN "User" owner
          ON owner.id = t."assignedManagerId" AND owner.status = 'ACTIVE'
        LEFT JOIN "TeamManager" tm ON tm."teamId" = team.id
        LEFT JOIN "User" head
          ON head.id = tm."managerId" AND head.status = 'ACTIVE'
        WHERE t."currentDueAt" < ${now}
          AND EXISTS (
            SELECT 1 FROM "TicketSlaEscalation" e
            WHERE e."ticketId" = t.id
              AND e.level = 'TEAM_LEAD'
              AND e."createdAt" >= t."currentDueAt"
              AND e."createdAt" <= ${ledBefore})
          AND NOT EXISTS (
            SELECT 1 FROM "TicketSlaEscalation" e
            WHERE e."ticketId" = t.id
              AND e.level = 'MANAGER'
              AND e."createdAt" >= t."currentDueAt")
        ORDER BY t."currentDueAt" ASC, t.id ASC
        LIMIT ${TICKET_REMINDER_BATCH_SIZE}
        FOR UPDATE OF t SKIP LOCKED`;
      for (const ticket of tickets) {
        await db.ticketSlaEscalation.create({
          data: {
            ticketId: ticket.id,
            level: 'MANAGER',
            dueAt: ticket.dueAt,
            createdAt: now,
          },
        });
        await notify(db, [ticket.managerId], {
          type: 'SLA_ESCALATED',
          actorUserId: null,
          ticketId: ticket.id,
        });
      }
      return tickets.length;
    }, transactionOptions);
  }
}
