const hours = Number(process.env.AUTO_CLOSE_AFTER_HOURS ?? 72);
if (!Number.isFinite(hours) || hours <= 0 || hours > 87600) {
  throw new Error('AUTO_CLOSE_AFTER_HOURS must be positive and at most 87600');
}

export const AUTO_CLOSE_AFTER_MS = hours * 60 * 60 * 1000;

export function autoCloseAt(ticket: {
  status: string;
  resolvedAt: Date | null;
}) {
  return ticket.status === 'RESOLVED' && ticket.resolvedAt
    ? new Date(ticket.resolvedAt.getTime() + AUTO_CLOSE_AFTER_MS)
    : null;
}

const waitingHours = Number(process.env.WAITING_AUTO_CLOSE_AFTER_HOURS ?? 168);
if (
  !Number.isFinite(waitingHours) ||
  waitingHours < 0 ||
  waitingHours > 87600
) {
  throw new Error(
    'WAITING_AUTO_CLOSE_AFTER_HOURS must be between 0 (off) and 87600',
  );
}

/** How long a ticket can wait on the requester before closing; 0 turns it off. */
export const WAITING_AUTO_CLOSE_AFTER_MS = waitingHours * 60 * 60 * 1000;

export function waitingAutoCloseAt(ticket: {
  status: string;
  waitingSince: Date | null;
}) {
  return WAITING_AUTO_CLOSE_AFTER_MS > 0 &&
    ticket.status === 'WAITING_FOR_EMPLOYEE' &&
    ticket.waitingSince
    ? new Date(ticket.waitingSince.getTime() + WAITING_AUTO_CLOSE_AFTER_MS)
    : null;
}
