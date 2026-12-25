import type {
  TicketPriority,
  TicketStatus,
} from '../../generated/prisma/client';
import {
  runtimeSettings,
  type RuntimeSettings,
} from '../settings/runtime-settings';

/**
 * Response targets (SLA). Due times are computed when a ticket is created,
 * when its priority changes, when it stops waiting on the requester and when
 * it is reopened, then stored, so queues and analytics just compare columns.
 *
 * - First response: from creation to the first public reply from support. It
 *   never pauses.
 * - Resolution: from creation (or the latest reopen) to resolution. Time spent
 *   in WAITING_FOR_EMPLOYEE is added back when the ticket stops waiting.
 * - Clocks count business hours, except Critical when it runs around the clock.
 * - "Due soon" begins in the last quarter of a window (the warn time).
 */

export type Schedule = {
  timezone: string;
  days: number[];
  start: number;
  end: number;
};
const MINUTE = 60_000;
const formatters = new Map<string, Intl.DateTimeFormat>();
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function validTimezone(timezone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

function formatter(timezone: string) {
  let format = formatters.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      weekday: 'short',
    });
    formatters.set(timezone, format);
  }
  return format;
}

/** The wall-clock date and time of an instant in a timezone. */
export function zonedParts(date: Date, timezone: string) {
  const parts: Record<string, string> = {};
  for (const part of formatter(timezone).formatToParts(date))
    parts[part.type] = part.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: weekdays.indexOf(parts.weekday) + 1,
    minute: Number(parts.hour) * 60 + Number(parts.minute),
    second: Number(parts.second),
  };
}

function offset(date: Date, timezone: string) {
  const p = zonedParts(date, timezone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, 0, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** The instant at which a timezone's clock shows this date and minute. */
export function zonedTime(
  year: number,
  month: number,
  day: number,
  minute: number,
  timezone: string,
) {
  const guess = Date.UTC(year, month - 1, day, 0, minute);
  let result = guess - offset(new Date(guess), timezone);
  const corrected = guess - offset(new Date(result), timezone);
  if (corrected !== result) result = corrected;
  return new Date(result);
}

type Day = { start: Date; end: Date; working: boolean; next: Date };
function day(cursor: Date, s: Schedule): Day {
  const p = zonedParts(cursor, s.timezone);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return {
    start: zonedTime(p.year, p.month, p.day, s.start, s.timezone),
    end: zonedTime(p.year, p.month, p.day, s.end, s.timezone),
    working: s.days.includes(p.weekday),
    next: zonedTime(
      next.getUTCFullYear(),
      next.getUTCMonth() + 1,
      next.getUTCDate(),
      0,
      s.timezone,
    ),
  };
}

/** Ten years of days: a guard against a misconfigured schedule. */
const MAX_DAYS = 3660;

export function addBusinessMinutes(start: Date, minutes: number, s: Schedule) {
  let cursor = start;
  let remaining = Math.max(0, minutes);
  for (let i = 0; i < MAX_DAYS; i++) {
    const d = day(cursor, s);
    if (d.working && cursor < d.end) {
      const from = cursor > d.start ? cursor : d.start;
      const available = (d.end.getTime() - from.getTime()) / MINUTE;
      if (remaining <= available)
        return new Date(from.getTime() + remaining * MINUTE);
      remaining -= available;
    }
    cursor = d.next;
  }
  throw new Error('Business hours schedule has no working time');
}

/** Whether a business-hours clock is counting at this moment. */
export function inBusinessHours(at: Date, s: Schedule) {
  const d = day(at, s);
  return d.working && at >= d.start && at < d.end;
}

export function businessMinutesBetween(a: Date, b: Date, s: Schedule) {
  if (b <= a) return 0;
  let total = 0;
  let cursor = a;
  for (let i = 0; i < MAX_DAYS && cursor < b; i++) {
    const d = day(cursor, s);
    if (d.working) {
      const from = Math.max(cursor.getTime(), d.start.getTime());
      const to = Math.min(b.getTime(), d.end.getTime());
      if (to > from) total += (to - from) / MINUTE;
    }
    cursor = d.next;
  }
  return Math.round(total);
}

const keys: Record<TicketPriority, string> = {
  CRITICAL: 'Critical',
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
};

export function targets(
  priority: TicketPriority,
  settings = runtimeSettings(),
) {
  const name = keys[priority];
  const read = (suffix: string) =>
    settings[`sla${name}${suffix}Minutes` as keyof RuntimeSettings] as number;
  return { response: read('Response'), resolution: read('Resolution') };
}

/** A clock for one priority: business hours, or around the clock. */
export function clock(priority: TicketPriority, settings = runtimeSettings()) {
  const schedule: Schedule = {
    timezone: settings.businessTimezone,
    days: settings.businessDays,
    start: settings.businessDayStartMinute,
    end: settings.businessDayEndMinute,
  };
  const aroundClock =
    priority === 'CRITICAL' && settings.slaCriticalAroundClock;
  return {
    add: (start: Date, minutes: number) =>
      aroundClock
        ? new Date(start.getTime() + minutes * MINUTE)
        : addBusinessMinutes(start, minutes, schedule),
    between: (a: Date, b: Date) =>
      aroundClock
        ? Math.max(0, Math.round((b.getTime() - a.getTime()) / MINUTE))
        : businessMinutesBetween(a, b, schedule),
    /** False outside working hours, when the clock stands still. */
    counting: (at: Date) => aroundClock || inBusinessHours(at, schedule),
  };
}

/** Warn when three quarters of the wall-clock window have passed. */
function warnAt(start: Date, due: Date) {
  return new Date(start.getTime() + (due.getTime() - start.getTime()) * 0.75);
}

type SlaTicket = {
  priority: TicketPriority;
  createdAt: Date;
  /** Set once line manager approval completes; starts the response clock. */
  approvedAt?: Date | null;
  firstRespondedAt: Date | null;
  resolutionClockStartedAt: Date | null;
  slaPausedMinutes: number;
};

/** Due and warn times for a ticket's current priority and paused time. */
export function dueTimes(ticket: SlaTicket, settings = runtimeSettings()) {
  const t = targets(ticket.priority, settings);
  const c = clock(ticket.priority, settings);
  const resolutionStart = ticket.resolutionClockStartedAt ?? ticket.createdAt;
  const resolutionDueAt = c.add(
    resolutionStart,
    t.resolution + ticket.slaPausedMinutes,
  );
  // After an approval, the response clock starts when it was approved.
  const responseStart = ticket.approvedAt ?? ticket.createdAt;
  const firstResponseDueAt = c.add(responseStart, t.response);
  return {
    firstResponseDueAt,
    firstResponseWarnAt: warnAt(responseStart, firstResponseDueAt),
    resolutionClockStartedAt: resolutionStart,
    resolutionDueAt,
    resolutionWarnAt: warnAt(resolutionStart, resolutionDueAt),
  };
}

/** Paused minutes to add when a ticket stops waiting on the requester. */
export function pausedSince(
  priority: TicketPriority,
  waitingSince: Date | null,
  now: Date,
  settings = runtimeSettings(),
) {
  return waitingSince
    ? clock(priority, settings).between(waitingSince, now)
    : 0;
}

export type SlaState =
  'ON_TRACK' | 'DUE_SOON' | 'OVERDUE' | 'PAUSED' | 'MET' | 'MISSED';

type StatusTicket = {
  priority: TicketPriority;
  status: TicketStatus;
  firstResponseDueAt: Date | null;
  firstResponseWarnAt: Date | null;
  firstRespondedAt: Date | null;
  resolutionDueAt: Date | null;
  resolutionWarnAt: Date | null;
  resolvedAt: Date | null;
  mergedIntoId?: number | null;
};

const finished = ['RESOLVED', 'CLOSED', 'CANCELLED', 'DECLINED'];

function state(
  due: Date | null,
  warn: Date | null,
  done: Date | null,
  now: Date,
): SlaState | null {
  if (!due) return null;
  if (done) return done <= due ? 'MET' : 'MISSED';
  if (now > due) return 'OVERDUE';
  if (warn && now >= warn) return 'DUE_SOON';
  return 'ON_TRACK';
}

/** What a ticket's clocks say right now, for lists and the ticket page. */
export function slaSummary(
  ticket: StatusTicket,
  now = new Date(),
  settings = runtimeSettings(),
) {
  const cancelled = ticket.status === 'CANCELLED';
  const merged = !!ticket.mergedIntoId && !finished.includes(ticket.status);
  const firstResponse = {
    dueAt: ticket.firstResponseDueAt,
    respondedAt: ticket.firstRespondedAt,
    state:
      cancelled && !ticket.firstRespondedAt
        ? null
        : merged && !ticket.firstRespondedAt && ticket.firstResponseDueAt
          ? ('PAUSED' as const)
          : state(
              ticket.firstResponseDueAt,
              ticket.firstResponseWarnAt,
              ticket.firstRespondedAt,
              now,
            ),
  };
  let resolutionState: SlaState | null;
  // Cancelled and declined tickets were never resolved: no resolution clock.
  if (cancelled || ticket.status === 'DECLINED') resolutionState = null;
  else if (finished.includes(ticket.status))
    resolutionState =
      ticket.resolvedAt && ticket.resolutionDueAt
        ? ticket.resolvedAt <= ticket.resolutionDueAt
          ? 'MET'
          : 'MISSED'
        : null;
  else if (merged || ticket.status === 'WAITING_FOR_EMPLOYEE')
    resolutionState = ticket.resolutionDueAt ? 'PAUSED' : null;
  else
    resolutionState = state(
      ticket.resolutionDueAt,
      ticket.resolutionWarnAt,
      null,
      now,
    );
  const resolution = { dueAt: ticket.resolutionDueAt, state: resolutionState };
  // The clock that matters now: first response until someone replies.
  const current =
    !finished.includes(ticket.status) &&
    firstResponse.state &&
    !ticket.firstRespondedAt
      ? { target: 'FIRST_RESPONSE' as const, ...firstResponse }
      : { target: 'RESOLUTION' as const, ...resolution };
  // A running clock that stands still now, outside working hours.
  const running =
    current.state === 'ON_TRACK' ||
    current.state === 'DUE_SOON' ||
    current.state === 'OVERDUE';
  return {
    firstResponse,
    resolution,
    current: {
      target: current.target,
      dueAt: current.dueAt,
      state: current.state,
      outsideHours: running && !clock(ticket.priority, settings).counting(now),
    },
  };
}

type ResumableTicket = SlaTicket & { waitingSince: Date | null };

/** Fields to store when a ticket stops waiting on the requester. */
export function resumeAfterWaiting(ticket: ResumableTicket, now: Date) {
  const slaPausedMinutes =
    ticket.slaPausedMinutes +
    pausedSince(ticket.priority, ticket.waitingSince, now);
  const due = dueTimes({ ...ticket, slaPausedMinutes });
  return {
    slaPausedMinutes,
    resolutionDueAt: due.resolutionDueAt,
    resolutionWarnAt: due.resolutionWarnAt,
  };
}
