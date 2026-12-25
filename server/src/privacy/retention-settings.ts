import { BadRequestException } from '@nestjs/common';

export const DAY_MS = 24 * 60 * 60 * 1000;
/** A shorter period waits this long before it applies, so it can be undone. */
export const SHORTENING_DELAY_MS = 7 * DAY_MS;

/** The periods the super admin sets, in days; null switches a step off. */
export type RetentionPeriods = {
  anonymizeAfterDays: number;
  deleteAnonymizedAfterDays: number | null;
  attachmentDays: number;
  auditSecurityDays: number;
  auditBusinessDays: number;
  autoEraseInactiveAfterDays: number | null;
  assistantConversationDays: number;
};
export type RetentionField = keyof RetentionPeriods;
export const RETENTION_FIELDS = [
  'anonymizeAfterDays',
  'deleteAnonymizedAfterDays',
  'attachmentDays',
  'auditSecurityDays',
  'auditBusinessDays',
  'autoEraseInactiveAfterDays',
  'assistantConversationDays',
] as const satisfies readonly RetentionField[];

export const RETENTION_DEFAULTS: Readonly<RetentionPeriods> = Object.freeze({
  anonymizeAfterDays: 3 * 365,
  deleteAnonymizedAfterDays: null,
  attachmentDays: 365,
  auditSecurityDays: 365,
  auditBusinessDays: 5 * 365,
  autoEraseInactiveAfterDays: null,
  assistantConversationDays: 90,
});

/** The shortest each period may be (the database refuses less too). */
export const RETENTION_MINIMUMS: Readonly<Record<RetentionField, number>> =
  Object.freeze({
    anonymizeAfterDays: 365,
    deleteAnonymizedAfterDays: 366,
    attachmentDays: 30,
    auditSecurityDays: 365,
    auditBusinessDays: 365,
    autoEraseInactiveAfterDays: 365,
    assistantConversationDays: 7,
  });
/** Ten years: long enough for any policy, short enough to catch typos. */
export const RETENTION_MAXIMUM_DAYS = 3650;
export const ASSISTANT_MAXIMUM_DAYS = 365;

/** Fixed clean-up periods (not settings). */
export const FIXED_CLEANUP = Object.freeze({
  mfaChallengeDays: 1,
  refreshTokenDays: 7,
  sessionDays: 30,
  accountTokenDays: 30,
  notificationDays: 180,
  auditIpDays: 90,
  backupRunDays: 365,
});

export type PendingChange = { value: number | null; effectiveAt: string };
export type PendingChanges = Partial<Record<RetentionField, PendingChange>>;

/** Keeps more data (or the same): such a change applies at once. */
export function keepsLonger(
  current: number | null,
  next: number | null,
): boolean {
  if (next === null) return true; // switching a removal step off
  if (current === null) return false; // switching one on removes data
  return next >= current;
}

export function validatePeriods(periods: RetentionPeriods) {
  for (const field of RETENTION_FIELDS) {
    const value = periods[field];
    if (value === null) {
      if (
        field !== 'deleteAnonymizedAfterDays' &&
        field !== 'autoEraseInactiveAfterDays'
      )
        throw new BadRequestException(`${field} is required`);
      continue;
    }
    if (!Number.isInteger(value))
      throw new BadRequestException(`${field} must be a whole number of days`);
    if (value < RETENTION_MINIMUMS[field])
      throw new BadRequestException(
        `${field} must be at least ${RETENTION_MINIMUMS[field]} days`,
      );
    if (value > RETENTION_MAXIMUM_DAYS)
      throw new BadRequestException(
        `${field} must be at most ${RETENTION_MAXIMUM_DAYS} days`,
      );
  }
  if (periods.assistantConversationDays > ASSISTANT_MAXIMUM_DAYS)
    throw new BadRequestException(
      `assistantConversationDays must be at most ${ASSISTANT_MAXIMUM_DAYS} days`,
    );
  if (periods.assistantConversationDays > periods.anonymizeAfterDays)
    throw new BadRequestException(
      'Assistant conversations must not be kept longer than tickets keep their personal content',
    );
  if (
    periods.deleteAnonymizedAfterDays !== null &&
    periods.deleteAnonymizedAfterDays <= periods.anonymizeAfterDays
  )
    throw new BadRequestException(
      'Deleting anonymized tickets must come after anonymizing them',
    );
}

/**
 * Applies a change request to the stored periods. Longer periods (and
 * switching a step off) apply now; shorter ones wait SHORTENING_DELAY_MS in
 * `pending`. Asking for the current value again cancels its pending change.
 * The combination of what applies now and what is pending must be valid.
 */
export function planChange(
  current: RetentionPeriods,
  pending: PendingChanges,
  requested: Partial<RetentionPeriods>,
  now: Date,
): { periods: RetentionPeriods; pending: PendingChanges } {
  const periods = { ...current };
  const nextPending: PendingChanges = { ...pending };
  const effectiveAt = new Date(now.getTime() + SHORTENING_DELAY_MS);
  for (const field of RETENTION_FIELDS) {
    if (!(field in requested) || requested[field] === undefined) continue;
    const value = requested[field];
    if (value === current[field]) {
      delete nextPending[field];
      continue;
    }
    if (keepsLonger(current[field], value)) {
      (periods as Record<RetentionField, number | null>)[field] = value;
      delete nextPending[field];
    } else {
      // A pending change keeps its date unless the value changes.
      const kept = nextPending[field];
      nextPending[field] =
        kept && kept.value === value
          ? kept
          : { value, effectiveAt: effectiveAt.toISOString() };
    }
  }
  validatePeriods(periods);
  validatePeriods(eventual(periods, nextPending));
  return { periods, pending: nextPending };
}

/** What the periods will be once every pending change has applied. */
export function eventual(
  periods: RetentionPeriods,
  pending: PendingChanges,
): RetentionPeriods {
  const result = { ...periods };
  for (const field of RETENTION_FIELDS) {
    const change = pending[field];
    if (change) (result as Record<string, number | null>)[field] = change.value;
  }
  return result;
}

/** Pending changes whose date has come move into the periods. */
export function applyDue(
  periods: RetentionPeriods,
  pending: PendingChanges,
  now: Date,
): { periods: RetentionPeriods; pending: PendingChanges; applied: string[] } {
  const result = { ...periods };
  const left: PendingChanges = {};
  const applied: string[] = [];
  for (const field of RETENTION_FIELDS) {
    const change = pending[field];
    if (!change) continue;
    if (new Date(change.effectiveAt) <= now) {
      (result as Record<string, number | null>)[field] = change.value;
      applied.push(field);
    } else left[field] = change;
  }
  return { periods: result, pending: left, applied };
}

/** Reads `pending` from the database, dropping anything malformed. */
export function parsePending(value: unknown): PendingChanges {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: PendingChanges = {};
  for (const field of RETENTION_FIELDS) {
    const item = (value as Record<string, unknown>)[field];
    if (
      item &&
      typeof item === 'object' &&
      'effectiveAt' in item &&
      'value' in item &&
      typeof item.effectiveAt === 'string' &&
      (item.value === null || typeof item.value === 'number')
    )
      result[field] = { value: item.value, effectiveAt: item.effectiveAt };
  }
  return result;
}

export function daysAgo(now: Date, days: number) {
  return new Date(now.getTime() - days * DAY_MS);
}
