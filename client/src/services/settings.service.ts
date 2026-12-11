import api from './api'

export type HelpSearchMode = 'HYBRID' | 'KEYWORD'
export type FeatureSettings = {
  aiDraftAssistance: boolean
  aiVoiceDictation: boolean
  aiRoutingSuggestions: boolean
  aiKnowledgeSuggestions: boolean
  helpSearchMode: HelpSearchMode
  /** Active tickets with no activity for this many days are flagged; 0 = off. */
  staleTicketDays: number
}
export type FeatureKey = Exclude<keyof FeatureSettings, 'helpSearchMode' | 'staleTicketDays'>
/** Everything the super admin can change. */
export type SystemSettings = FeatureSettings & {
  autoCloseAfterHours: number
  autoCloseWarningHours: number
  waitingReminderAfterHours: number
  waitingReminderMax: number
  waitingAutoCloseAfterHours: number
  notificationEmailDelaySeconds: number
  helpSearchHourlyLimit: number
  helpSearchDailyLimit: number
  /** Hours after the team lead hears of an overdue ticket before its manager does; 0 = both at once. */
  slaManagerEscalationHours: number
  approvalReminderHours: number
  approvalReminderMax: number
  approvalEscalationDays: number
  /** Daily database backup (super admin only). */
  backupEnabled: boolean
  /** Minutes after midnight, business time. */
  backupTimeMinute: number
  /** Two-step sign-in for whole roles (admins always need it). */
  mfaRequiredManagers: boolean
  mfaRequiredAgents: boolean
  mfaRequiredEmployees: boolean
  /** Shown on the public privacy notice (admins change it). */
  privacyContactName: string | null
  privacyContactEmail: string | null
  /** Most tickets one all-tickets export may hold (super admin). */
  ticketExportMaxTickets: number
} & SlaSettings
/** Default priority, response targets (minutes) and business hours. */
export type SlaSettings = {
  defaultPriority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
  slaCriticalResponseMinutes: number
  slaCriticalResolutionMinutes: number
  slaHighResponseMinutes: number
  slaHighResolutionMinutes: number
  slaMediumResponseMinutes: number
  slaMediumResolutionMinutes: number
  slaLowResponseMinutes: number
  slaLowResolutionMinutes: number
  slaCriticalAroundClock: boolean
  businessTimezone: string
  businessDays: number[]
  businessDayStartMinute: number
  businessDayEndMinute: number
}
export const getSystemSettings = async (signal?: AbortSignal) =>
  (await api.get<SystemSettings>('/settings', { signal })).data

export const DISABLED_BY_ADMINISTRATION = 'Disabled by administration'

let cached: { at: number; value: Promise<FeatureSettings> } | null = null
/** Shared across components for a few seconds so one page load makes one request. */
export function getFeatures(signal?: AbortSignal) {
  if (!cached || Date.now() - cached.at > 5000) {
    const value = api.get<FeatureSettings>('/settings/features').then((r) => r.data)
    value.catch(() => { cached = null })
    cached = { at: Date.now(), value }
  }
  const value = cached.value
  return signal
    ? new Promise<FeatureSettings>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        value.then(resolve, reject)
      })
    : value
}
export async function saveSettings(changes: Partial<SystemSettings>) {
  const saved = (await api.put<SystemSettings>('/settings', changes)).data
  cached = { at: Date.now(), value: Promise.resolve(saved) }
  return saved
}
