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
});

let current: RuntimeSettings = { ...SETTINGS_DEFAULTS };

export const runtimeSettings = (): Readonly<RuntimeSettings> => current;
export function setRuntimeSettings(next: RuntimeSettings) {
  current = { ...next };
}
