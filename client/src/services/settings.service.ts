import api from './api'

export type HelpSearchMode = 'HYBRID' | 'KEYWORD'
export type FeatureSettings = {
  aiDraftAssistance: boolean
  aiVoiceDictation: boolean
  aiRoutingSuggestions: boolean
  aiKnowledgeSuggestions: boolean
  helpSearchMode: HelpSearchMode
}
export type FeatureKey = Exclude<keyof FeatureSettings, 'helpSearchMode'>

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
export async function saveSettings(changes: Partial<FeatureSettings>) {
  const saved = (await api.put<FeatureSettings>('/settings', changes)).data
  cached = { at: Date.now(), value: Promise.resolve(saved) }
  return saved
}
