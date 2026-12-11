/**
 * The super admin's settings, kept in memory so hot paths (ticket responses,
 * sweeps) read them synchronously. SystemSettingsService loads them at start,
 * refreshes them every few seconds and right after a save. Until then, and in
 * unit tests, the defaults apply.
 */
export type RuntimeSettings = {
  aiDraftAssistance: boolean;
  aiVoiceDictation: boolean;
  aiRoutingSuggestions: boolean;
  aiKnowledgeSuggestions: boolean;
  helpSearchMode: 'HYBRID' | 'KEYWORD';
  autoCloseAfterHours: number;
  autoCloseWarningHours: number;
  waitingReminderAfterHours: number;
  waitingReminderMax: number;
  waitingAutoCloseAfterHours: number;
  notificationEmailDelaySeconds: number;
  helpSearchHourlyLimit: number;
  helpSearchDailyLimit: number;
  defaultPriority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  slaCriticalResponseMinutes: number;
  slaCriticalResolutionMinutes: number;
  slaHighResponseMinutes: number;
  slaHighResolutionMinutes: number;
  slaMediumResponseMinutes: number;
  slaMediumResolutionMinutes: number;
  slaLowResponseMinutes: number;
  slaLowResolutionMinutes: number;
  slaCriticalAroundClock: boolean;
  businessTimezone: string;
  businessDays: number[];
  businessDayStartMinute: number;
  businessDayEndMinute: number;
  staleTicketDays: number;
  slaManagerEscalationHours: number;
  approvalReminderHours: number;
  approvalReminderMax: number;
  approvalEscalationDays: number;
  backupEnabled: boolean;
  backupTimeMinute: number;
  mfaRequiredManagers: boolean;
  mfaRequiredAgents: boolean;
  mfaRequiredEmployees: boolean;
  /** Shown on the public privacy page; empty until an admin sets it. */
  privacyContactName: string | null;
  privacyContactEmail: string | null;
  /** Most tickets one all-tickets export may hold. */
  ticketExportMaxTickets: number;
};

export const SETTINGS_DEFAULTS: Readonly<RuntimeSettings> = Object.freeze({
  aiDraftAssistance: true,
  aiVoiceDictation: true,
  // Off until turned on: these suggestions were paused before this switch existed.
  aiRoutingSuggestions: false,
  aiKnowledgeSuggestions: true,
  helpSearchMode: 'HYBRID',
  autoCloseAfterHours: 72,
  autoCloseWarningHours: 24,
  waitingReminderAfterHours: 48,
  waitingReminderMax: 2,
  waitingAutoCloseAfterHours: 168,
  notificationEmailDelaySeconds: 120,
  helpSearchHourlyLimit: 20,
  helpSearchDailyLimit: 1000,
  defaultPriority: 'MEDIUM',
  // Business minutes: a business day is 9:00–17:00 (480 minutes).
  slaCriticalResponseMinutes: 60,
  slaCriticalResolutionMinutes: 480,
  slaHighResponseMinutes: 240,
  slaHighResolutionMinutes: 960,
  slaMediumResponseMinutes: 480,
  slaMediumResolutionMinutes: 2400,
  slaLowResponseMinutes: 960,
  slaLowResolutionMinutes: 4800,
  slaCriticalAroundClock: true,
  businessTimezone: 'UTC',
  businessDays: [1, 2, 3, 4, 5],
  businessDayStartMinute: 540,
  businessDayEndMinute: 1020,
  // Active tickets with no activity for this many days are flagged; 0 = off.
  staleTicketDays: 3,
  // An overdue ticket's team lead is told at once, its manager this much later.
  slaManagerEscalationHours: 4,
  // Undecided approvers are reminded this often, this many times, and
  // escalated to their primary line manager after this many days.
  approvalReminderHours: 48,
  approvalReminderMax: 2,
  approvalEscalationDays: 5,
  // Daily database backup at 02:00 business time.
  backupEnabled: true,
  backupTimeMinute: 120,
  // Two-step sign-in for these roles too (admins always need it).
  mfaRequiredManagers: false,
  mfaRequiredAgents: false,
  mfaRequiredEmployees: false,
  privacyContactName: null,
  privacyContactEmail: null,
  ticketExportMaxTickets: 10000,
});

let current: RuntimeSettings = { ...SETTINGS_DEFAULTS };

export const runtimeSettings = (): Readonly<RuntimeSettings> => current;
export function setRuntimeSettings(next: RuntimeSettings) {
  current = { ...next };
}
