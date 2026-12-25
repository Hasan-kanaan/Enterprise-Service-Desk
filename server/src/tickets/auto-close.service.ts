import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isSerializationConflict } from '../prisma/transactions';
import {
  autoCloseAfterMs,
  autoCloseAt,
  autoCloseWarningLeadMs,
  waitingAutoCloseAfterMs,
  waitingCloseWarningLeadMs,
} from './auto-close.config';
import { notify, notifyWatchers } from '../notifications/notification-events';
import { releaseFollowers } from './links/merged-tickets';

export const AUTO_CLOSE_BATCH_SIZE = 25;
export const AUTO_CLOSE_MAX_BATCHES = 40;
export const WAITING_CLOSE_BATCH_SIZE = 25;

@Injectable()
export class AutoCloseService {
  constructor(private readonly prisma: PrismaService) {}

  async runSweep(now: Date) {
    if (!Number.isFinite(now.getTime())) throw new Error('Invalid sweep time');
    const cutoff = new Date(now.getTime() - autoCloseAfterMs());
    const warnedBy = new Date(now.getTime() - autoCloseWarningLeadMs());
    let closed = 0;
    for (let batch = 0; batch < AUTO_CLOSE_MAX_BATCHES; batch++) {
      try {
        const result = await this.prisma.$transaction(
          async (db) => {
            const candidates = await db.$queryRaw<{ id: number }[]>`
            SELECT id FROM "Ticket"
            WHERE status = 'RESOLVED' AND "resolvedAt" <= ${cutoff}
              AND "closingWarnedAt" <= ${warnedBy}
              AND ("closingNotBefore" IS NULL OR "closingNotBefore" <= ${now})
            ORDER BY "resolvedAt" ASC
            LIMIT ${AUTO_CLOSE_BATCH_SIZE}
            FOR UPDATE SKIP LOCKED`;
            let count = 0;
            for (const { id } of candidates) {
              const ticket = await db.ticket.findUnique({
                where: { id },
                select: {
                  requesterId: true,
                  status: true,
                  resolvedAt: true,
                  closingWarnedAt: true,
                  closingNotBefore: true,
                  workCycles: {
                    orderBy: { sequenceNumber: 'desc' },
                    take: 1,
                    select: {
                      id: true,
                      outcome: true,
                      endedAt: true,
                      closedAt: true,
                    },
                  },
                },
              });
              const closesAt = ticket && autoCloseAt(ticket, now);
              if (!closesAt || !ticket.closingWarnedAt || closesAt > now)
                continue;
              const cycle = ticket.workCycles[0];
              if (
                !cycle ||
                cycle.outcome !== 'RESOLVED' ||
                !cycle.endedAt ||
                cycle.closedAt
              ) {
                throw new Error(
                  `Resolved ticket ${id} has no unclosed resolved cycle`,
                );
              }
              await db.ticketWorkCycle.update({
                where: { id: cycle.id },
                data: {
                  outcome: 'CLOSED',
                  closedAt: now,
                  closedById: null,
                  closeSource: 'AUTO_TIMEOUT',
                },
              });
              await db.ticket.update({
                where: { id },
                data: { status: 'CLOSED', closedAt: now },
              });
              await notify(db, [ticket.requesterId], {
                type: 'CLOSED_AUTOMATICALLY',
                actorUserId: null,
                ticketId: id,
              });
              count++;
            }
            return { selected: candidates.length, closed: count };
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            timeout: 30000,
          },
        );
        closed += result.closed;
        if (result.selected < AUTO_CLOSE_BATCH_SIZE) break;
      } catch (error) {
        if (isSerializationConflict(error)) break;
        throw error;
      }
    }
    return { closed };
  }

  /**
   * Closes tickets that have waited on the requester for too long. The cycle
   * ends with outcome CLOSED and close source NO_RESPONSE (not a resolution,
   * so it isn't rated or counted as resolved), and the requester is told.
   */
  async runWaitingSweep(now: Date) {
    if (!Number.isFinite(now.getTime())) throw new Error('Invalid sweep time');
    if (waitingAutoCloseAfterMs() <= 0) return { closed: 0 };
    const cutoff = new Date(now.getTime() - waitingAutoCloseAfterMs());
    const warnedBy = new Date(now.getTime() - waitingCloseWarningLeadMs());
    let closed = 0;
    for (let batch = 0; batch < AUTO_CLOSE_MAX_BATCHES; batch++) {
      try {
        const result = await this.prisma.$transaction(
          async (db) => {
            const candidates = await db.$queryRaw<{ id: number }[]>`
            SELECT id FROM "Ticket"
            WHERE status = 'WAITING_FOR_EMPLOYEE' AND "waitingSince" <= ${cutoff}
              AND "closingWarnedAt" <= ${warnedBy}
              AND ("closingNotBefore" IS NULL OR "closingNotBefore" <= ${now})
            ORDER BY "waitingSince" ASC, id ASC
            LIMIT ${WAITING_CLOSE_BATCH_SIZE}
            FOR UPDATE SKIP LOCKED`;
            let count = 0;
            for (const { id } of candidates) {
              const ticket = await db.ticket.findUniqueOrThrow({
                where: { id },
                select: {
                  requesterId: true,
                  assignedTeamId: true,
                  assignedAgentId: true,
                  workCycles: {
                    orderBy: { sequenceNumber: 'desc' },
                    take: 1,
                    select: { id: true, outcome: true },
                  },
                },
              });
              const cycle = ticket.workCycles[0];
              if (!cycle || cycle.outcome !== null)
                throw new Error(`Waiting ticket ${id} has no open work cycle`);
              await db.ticketWorkCycle.update({
                where: { id: cycle.id },
                data: {
                  outcome: 'CLOSED',
                  endedAt: now,
                  endedById: null,
                  closedAt: now,
                  closedById: null,
                  closeSource: 'NO_RESPONSE',
                  endingTeamId: ticket.assignedTeamId,
                  endingAgentId: ticket.assignedAgentId,
                  ownershipSnapshotBasis: 'END_OF_WORK',
                  ownershipCapturedAt: now,
                },
              });
              await db.ticket.update({
                where: { id },
                data: { status: 'CLOSED', closedAt: now, waitingSince: null },
              });
              await releaseFollowers(
                db,
                id,
                `Ticket #${id} was closed because nobody replied.`,
                null,
                now,
              );
              await notify(db, [ticket.requesterId], {
                type: 'CLOSED_NO_RESPONSE',
                actorUserId: null,
                ticketId: id,
              });
              await notifyWatchers(db, {
                type: 'CLOSED_NO_RESPONSE',
                actorUserId: null,
                ticketId: id,
                requesterId: ticket.requesterId,
              });
              count++;
            }
            return { selected: candidates.length, closed: count };
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            timeout: 30000,
          },
        );
        closed += result.closed;
        if (result.selected < WAITING_CLOSE_BATCH_SIZE) break;
      } catch (error) {
        if (isSerializationConflict(error)) break;
        throw error;
      }
    }
    return { closed };
  }
}
