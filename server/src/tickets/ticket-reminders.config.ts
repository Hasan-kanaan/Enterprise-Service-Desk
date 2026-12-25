import { runtimeSettings } from '../settings/runtime-settings';

const HOUR_MS = 60 * 60 * 1000;

/** Gap between "waiting on you" reminders, counted from entering the state. */
export const waitingReminderIntervalMs = () =>
  runtimeSettings().waitingReminderAfterHours * HOUR_MS;

/** Reminders per waiting period; 0 turns reminders off. */
export const waitingReminderMax = () => runtimeSettings().waitingReminderMax;

export const TICKET_REMINDER_SWEEP_INTERVAL_MS = 10 * 60 * 1000;
/** Tickets per transaction; each creates a notification and an email row. */
export const TICKET_REMINDER_BATCH_SIZE = 25;
export const TICKET_REMINDER_MAX_BATCHES = 20;
export const TICKET_REMINDER_TRANSACTION_TIMEOUT_MS = 30_000;
