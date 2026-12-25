import { Prisma } from '../../generated/prisma/client';
import { runtimeSettings } from '../settings/runtime-settings';

export const ticketSorts = [
  'urgent',
  'newest',
  'oldest',
  'activity',
  'quiet',
  'priority',
] as const;
export type TicketSort = (typeof ticketSorts)[number];

/** Support work queues open most urgent first; everything else newest first. */
export const OPERATIONAL_QUEUES = ['unassigned', 'assigned', 'team'];

/** Statuses where the ticket is waiting on support, so silence matters. */
const STALE_STATUSES = ['NEW', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED'] as const;

export function staleCutoff(now = new Date()): Date | null {
  const days = runtimeSettings().staleTicketDays;
  return days > 0 ? new Date(now.getTime() - days * 86_400_000) : null;
}

/** Active tickets waiting on support with no activity since the cutoff. */
export function staleWhere(cutoff = staleCutoff()): Prisma.TicketWhereInput {
  if (!cutoff) return { id: -1 };
  return {
    status: { in: [...STALE_STATUSES] },
    mergedIntoId: null,
    lastActivityAt: { lt: cutoff },
  };
}

export function isStale(
  ticket: {
    status: string;
    lastActivityAt: Date;
    mergedIntoId: number | null;
  },
  cutoff: Date | null,
) {
  return (
    !!cutoff &&
    ticket.mergedIntoId === null &&
    (STALE_STATUSES as readonly string[]).includes(ticket.status) &&
    ticket.lastActivityAt < cutoff
  );
}

export function orderFor(sort: Exclude<TicketSort, 'newest'>) {
  switch (sort) {
    case 'urgent':
      return [
        { currentDueAt: { sort: 'asc', nulls: 'last' } },
        { priority: 'desc' },
        { id: 'desc' },
      ] satisfies Prisma.TicketOrderByWithRelationInput[];
    case 'oldest':
      return [
        { createdAt: 'asc' },
        { id: 'asc' },
      ] satisfies Prisma.TicketOrderByWithRelationInput[];
    case 'activity':
      return [
        { lastActivityAt: 'desc' },
        { id: 'desc' },
      ] satisfies Prisma.TicketOrderByWithRelationInput[];
    case 'quiet':
      return [
        { lastActivityAt: 'asc' },
        { id: 'asc' },
      ] satisfies Prisma.TicketOrderByWithRelationInput[];
    case 'priority':
      return [
        { priority: 'desc' },
        { createdAt: 'desc' },
        { id: 'desc' },
      ] satisfies Prisma.TicketOrderByWithRelationInput[];
  }
}
