import { zonedParts, zonedTime } from '../tickets/sla';
import { RETENTION_DAYS } from './backup-store';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** The health page turns red after this long without a successful backup. */
export const BACKUP_STALE_AFTER_MS = 26 * HOUR_MS;
/** Google Cloud's Always Free tier: 5 GB-months of Standard storage. */
export const BACKUP_FREE_TIER_BYTES = 5 * 1024 ** 3;
export const BACKUP_WARN_BYTES = 4 * 1024 ** 3;
/**
 * Most objects kept at once: up to 7 daily (one per day, Sundays excluded,
 * plus the day lifecycle deletion may lag) and 5 weekly ones (28 days + lag).
 */
export const BACKUP_STEADY_OBJECTS = 7 + 5;
/** Lifecycle rules delete within about a day of the age they name. */
export const LIFECYCLE_LAG_MS = DAY_MS;

type Schedule = { backupTimeMinute: number; businessTimezone: string };

const pad = (value: number) => String(value).padStart(2, '0');

/** Today's scheduled run: its day (business time) and when it is due. */
export function scheduledSlot(now: Date, settings: Schedule) {
  const p = zonedParts(now, settings.businessTimezone);
  return {
    slot: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    dueAt: zonedTime(
      p.year,
      p.month,
      p.day,
      settings.backupTimeMinute,
      settings.businessTimezone,
    ),
  };
}

/** When the next scheduled backup starts; null when backups are switched off. */
export function nextBackupAt(
  now: Date,
  settings: Schedule & { backupEnabled: boolean },
  todayDone: boolean,
) {
  if (!settings.backupEnabled) return null;
  const { dueAt } = scheduledSlot(now, settings);
  if (!todayDone) return dueAt > now ? dueAt : now;
  const p = zonedParts(now, settings.businessTimezone);
  const tomorrow = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return zonedTime(
    tomorrow.getUTCFullYear(),
    tomorrow.getUTCMonth() + 1,
    tomorrow.getUTCDate(),
    settings.backupTimeMinute,
    settings.businessTimezone,
  );
}

/** Oldest finish time still kept for each prefix, lifecycle lag included. */
export function retainedSince(now: Date) {
  return {
    DAILY: new Date(
      now.getTime() - RETENTION_DAYS.DAILY * DAY_MS - LIFECYCLE_LAG_MS,
    ),
    WEEKLY: new Date(
      now.getTime() - RETENTION_DAYS.WEEKLY * DAY_MS - LIFECYCLE_LAG_MS,
    ),
  };
}

/**
 * Storage use: what the recorded backups still kept add up to, and what a
 * full retention window of backups the size of the latest one would take.
 */
export function storageEstimate(
  retainedSizes: number[],
  latestSize: number | null,
) {
  const retainedBytes = retainedSizes.reduce((sum, size) => sum + size, 0);
  const projectedBytes = (latestSize ?? 0) * BACKUP_STEADY_OBJECTS;
  return {
    retainedBytes,
    retainedCount: retainedSizes.length,
    projectedBytes,
    limitBytes: BACKUP_FREE_TIER_BYTES,
    warnBytes: BACKUP_WARN_BYTES,
    /** How many backups the latest one's size fits in the free 5 GB. */
    fitInLimit: latestSize
      ? Math.floor(BACKUP_FREE_TIER_BYTES / latestSize)
      : null,
    warning: Math.max(retainedBytes, projectedBytes) > BACKUP_WARN_BYTES,
  };
}
