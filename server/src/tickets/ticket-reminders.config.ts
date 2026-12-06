import { AUTO_CLOSE_AFTER_MS } from './auto-close.config';

const HOUR_MS = 60 * 60 * 1000;

function hours(name: string, fallback: number, allowZero = false) {
  const value = Number(process.env[name] ?? fallback);
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    (!allowZero && value === 0) ||
    value > 87600
  )
    throw new Error(`${name} must be a positive number of hours`);
  return value;
}

/**
 * How long before automatic closing the requester is warned. Never more than
 * half the auto-close window, so short windows still get a useful warning.
 */
export const AUTO_CLOSE_WARNING_LEAD_MS = Math.min(
  hours('AUTO_CLOSE_WARNING_HOURS', 24) * HOUR_MS,
  AUTO_CLOSE_AFTER_MS / 2,
);

/** Gap between "waiting on you" reminders, counted from entering the state. */
export const WAITING_REMINDER_INTERVAL_MS =
  hours('WAITING_REMINDER_AFTER_HOURS', 48) * HOUR_MS;

const max = Number(process.env.WAITING_REMINDER_MAX ?? 2);
if (!Number.isInteger(max) || max < 0 || max > 10)
  throw new Error('WAITING_REMINDER_MAX must be an integer from 0 to 10');
/** Reminders per waiting period; 0 turns reminders off. */
export const WAITING_REMINDER_MAX = max;

export const TICKET_REMINDER_SWEEP_INTERVAL_MS = 10 * 60 * 1000;
/** Tickets per transaction; each creates a notification and an email row. */
export const TICKET_REMINDER_BATCH_SIZE = 25;
export const TICKET_REMINDER_MAX_BATCHES = 20;
export const TICKET_REMINDER_TRANSACTION_TIMEOUT_MS = 30_000;
