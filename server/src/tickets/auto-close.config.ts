import { runtimeSettings } from '../settings/runtime-settings';

const HOUR_MS = 60 * 60 * 1000;

/** How long a resolved ticket stays open before closing (super admin setting). */
export const autoCloseAfterMs = () =>
  runtimeSettings().autoCloseAfterHours * HOUR_MS;

export function autoCloseAt(ticket: {
  status: string;
  resolvedAt: Date | null;
}) {
  return ticket.status === 'RESOLVED' && ticket.resolvedAt
    ? new Date(ticket.resolvedAt.getTime() + autoCloseAfterMs())
    : null;
}

/** How long a ticket can wait on the requester before closing; 0 turns it off. */
export const waitingAutoCloseAfterMs = () =>
  runtimeSettings().waitingAutoCloseAfterHours * HOUR_MS;

export function waitingAutoCloseAt(ticket: {
  status: string;
  waitingSince: Date | null;
}) {
  const after = waitingAutoCloseAfterMs();
  return after > 0 &&
    ticket.status === 'WAITING_FOR_EMPLOYEE' &&
    ticket.waitingSince
    ? new Date(ticket.waitingSince.getTime() + after)
    : null;
}
