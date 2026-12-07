import { BadRequestException } from '@nestjs/common';
import { Prisma, TicketPriority } from '../../generated/prisma/client';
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
export const OPERATIONAL_QUEUES = [
  'intake',
  'mine',
  'primary',
  'collaboration',
  'team',
];

/** Statuses where the ticket is waiting on support, so silence matters. */
const STALE_STATUSES = ['NEW', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED'] as const;

const PRIORITY_RANK: TicketPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
/** Priorities that come after `priority` when sorting highest first. */
const lowerThan = (priority: TicketPriority) =>
  PRIORITY_RANK.slice(0, PRIORITY_RANK.indexOf(priority));

type Row = {
  id: number;
  createdAt: Date;
  lastActivityAt: Date;
  currentDueAt: Date | null;
  priority: TicketPriority;
};
/** Where the previous page ended, in the sort's own keys. */
type Position = {
  id: number;
  date: Date | null;
  priority?: TicketPriority;
};

export function staleCutoff(now = new Date()): Date | null {
  const days = runtimeSettings().staleTicketDays;
  return days > 0 ? new Date(now.getTime() - days * 86_400_000) : null;
}

/** Active tickets waiting on support with no activity since the cutoff. */
export function staleWhere(cutoff = staleCutoff()): Prisma.TicketWhereInput {
  if (!cutoff) return { id: -1 };
  return {
    status: { in: [...STALE_STATUSES] },
    lastActivityAt: { lt: cutoff },
  };
}

export function isStale(
  ticket: { status: string; lastActivityAt: Date },
  cutoff: Date | null,
) {
  return (
    !!cutoff &&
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

const dateKey: Record<Exclude<TicketSort, 'newest'>, keyof Row | null> = {
  urgent: 'currentDueAt',
  oldest: 'createdAt',
  activity: 'lastActivityAt',
  quiet: 'lastActivityAt',
  priority: 'createdAt',
};

export function encodeCursor(sort: Exclude<TicketSort, 'newest'>, row: Row) {
  const date = row[dateKey[sort]!] as Date | null;
  const value: unknown[] = [2, sort, row.id, date ? date.toISOString() : null];
  if (sort === 'urgent' || sort === 'priority') value.push(row.priority);
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function decodeCursor(
  sort: Exclude<TicketSort, 'newest'>,
  cursor: string | undefined,
): Position | undefined {
  if (cursor === undefined) return undefined;
  try {
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(cursor)) throw new Error();
    const value: unknown = JSON.parse(
      Buffer.from(cursor, 'base64url').toString(),
    );
    const withPriority = sort === 'urgent' || sort === 'priority';
    if (
      !Array.isArray(value) ||
      value.length !== (withPriority ? 5 : 4) ||
      value[0] !== 2 ||
      value[1] !== sort ||
      !Number.isSafeInteger(value[2]) ||
      Number(value[2]) < 1 ||
      Number(value[2]) > 2147483647
    )
      throw new Error();
    let date: Date | null = null;
    if (value[3] !== null) {
      if (typeof value[3] !== 'string') throw new Error();
      date = new Date(value[3]);
      if (Number.isNaN(date.getTime()) || date.toISOString() !== value[3])
        throw new Error();
    } else if (sort !== 'urgent') throw new Error();
    const position: Position = { id: Number(value[2]), date };
    if (withPriority) {
      if (!PRIORITY_RANK.includes(value[4] as TicketPriority))
        throw new Error();
      position.priority = value[4] as TicketPriority;
    }
    return position;
  } catch {
    throw new BadRequestException('Invalid list cursor');
  }
}

/** Rows strictly after `position` in the sort order. */
export function afterWhere(
  sort: Exclude<TicketSort, 'newest'>,
  position?: Position,
): Prisma.TicketWhereInput {
  if (!position) return {};
  const { id, date, priority } = position;
  switch (sort) {
    case 'oldest':
      return {
        OR: [
          { createdAt: { gt: date! } },
          { createdAt: date!, id: { gt: id } },
        ],
      };
    case 'activity':
      return {
        OR: [
          { lastActivityAt: { lt: date! } },
          { lastActivityAt: date!, id: { lt: id } },
        ],
      };
    case 'quiet':
      return {
        OR: [
          { lastActivityAt: { gt: date! } },
          { lastActivityAt: date!, id: { gt: id } },
        ],
      };
    case 'priority':
      return {
        OR: [
          { priority: { in: lowerThan(priority!) } },
          { priority, createdAt: { lt: date! } },
          { priority, createdAt: date!, id: { lt: id } },
        ],
      };
    case 'urgent': {
      const tail: Prisma.TicketWhereInput[] = [
        { priority: { in: lowerThan(priority!) } },
        { priority, id: { lt: id } },
      ];
      if (date === null) return { currentDueAt: null, OR: tail };
      return {
        OR: [
          { currentDueAt: { gt: date } },
          { currentDueAt: null },
          { currentDueAt: date, OR: tail },
        ],
      };
    }
  }
}
