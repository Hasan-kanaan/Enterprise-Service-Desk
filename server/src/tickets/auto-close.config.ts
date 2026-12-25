import { runtimeSettings } from '../settings/runtime-settings';

const HOUR_MS = 60 * 60 * 1000;

type ClosingState = {
  closingWarnedAt?: Date | null;
  closingNotBefore?: Date | null;
};

export type ClosingHours = {
  autoCloseAfterHours: number;
  autoCloseWarningHours: number;
  waitingAutoCloseAfterHours: number;
};

/** How long a resolved ticket stays open before closing (super admin setting). */
export const autoCloseAfterMs = (settings: ClosingHours = runtimeSettings()) =>
  settings.autoCloseAfterHours * HOUR_MS;

/** How long a ticket can wait on the requester before closing; 0 turns it off. */
export const waitingAutoCloseAfterMs = (
  settings: ClosingHours = runtimeSettings(),
) => settings.waitingAutoCloseAfterHours * HOUR_MS;

export const autoCloseWarningLeadMs = (
  settings: ClosingHours = runtimeSettings(),
) =>
  Math.min(
    settings.autoCloseWarningHours * HOUR_MS,
    autoCloseAfterMs(settings) / 2,
  );

export const waitingCloseWarningLeadMs = (
  settings: ClosingHours = runtimeSettings(),
) =>
  Math.min(
    settings.autoCloseWarningHours * HOUR_MS,
    waitingAutoCloseAfterMs(settings) / 2,
  );

function closesAt(
  since: Date,
  afterMs: number,
  leadMs: number,
  ticket: ClosingState,
  now: Date,
) {
  return new Date(
    Math.max(
      since.getTime() + afterMs,
      ticket.closingNotBefore?.getTime() ?? 0,
      (ticket.closingWarnedAt ?? now).getTime() + leadMs,
    ),
  );
}

export function autoCloseAt(
  ticket: { status: string; resolvedAt: Date | null } & ClosingState,
  now = new Date(),
) {
  return ticket.status === 'RESOLVED' && ticket.resolvedAt
    ? closesAt(
        ticket.resolvedAt,
        autoCloseAfterMs(),
        autoCloseWarningLeadMs(),
        ticket,
        now,
      )
    : null;
}

export function waitingAutoCloseAt(
  ticket: { status: string; waitingSince: Date | null } & ClosingState,
  now = new Date(),
) {
  return waitingAutoCloseAfterMs() > 0 &&
    ticket.status === 'WAITING_FOR_EMPLOYEE' &&
    ticket.waitingSince
    ? closesAt(
        ticket.waitingSince,
        waitingAutoCloseAfterMs(),
        waitingCloseWarningLeadMs(),
        ticket,
        now,
      )
    : null;
}
