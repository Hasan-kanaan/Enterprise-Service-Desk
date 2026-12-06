import '@/help.css'
import { useState } from 'react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { getApiErrorMessage } from '@/services/api'
import {
  getFeatures,
  saveSettings,
  type FeatureKey,
  type FeatureSettings,
} from '@/services/settings.service'

const aiSwitches: { key: FeatureKey; label: string; help: string }[] = [
  { key: 'aiDraftAssistance', label: 'AI assistance on new tickets', help: 'Employees can have AI fill in the ticket form from their description.' },
  { key: 'aiVoiceDictation', label: 'Voice dictation', help: 'Employees can describe a problem by voice; speech is transcribed by Gemini.' },
  { key: 'aiRoutingSuggestions', label: 'AI routing suggestions', help: 'Managers can ask AI for category, priority, team and agent suggestions.' },
  { key: 'aiKnowledgeSuggestions', label: 'AI solution suggestions', help: 'Agents and managers can ask AI for a suggested fix based on company knowledge.' },
]

/** SUPER_ADMIN switches for AI features and help article search. Changes apply immediately. */
export function SystemSettingsPage() {
  const resource = useResource(getFeatures)
  const [saving, setSaving] = useState(false)
  const [settings, setSettings] = useState<FeatureSettings | null>(null)
  const current = settings ?? resource.data
  const save = async (changes: Partial<FeatureSettings>) => {
    setSaving(true)
    try {
      setSettings(await saveSettings(changes))
      toast.success('Saved. The change applies right away.')
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not save the setting'))
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="settings-page">
      <header className="page-heading">
        <div>
          <h1>AI and search settings</h1>
          <p className="muted">Changes apply immediately, with no restart. Disabled features show "Disabled by administration".</p>
        </div>
      </header>
      {!current && resource.loading ? (
        <LoadingState label="Loading settings..." />
      ) : !current ? (
        <ErrorState error={resource.error} onRetry={resource.reload} resourceName="settings" />
      ) : (
        <>
          <section className="panel" aria-labelledby="ai-settings">
            <h2 id="ai-settings">AI on tickets</h2>
            {aiSwitches.map(({ key, label, help }) => (
              <label key={key} className="check-option settings-switch">
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={label}
                  checked={current[key]}
                  disabled={saving}
                  onChange={(event) => void save({ [key]: event.target.checked })}
                />
                <span>
                  <strong>{label}</strong>
                  <br />
                  <span className="muted">{help}</span>
                </span>
              </label>
            ))}
          </section>
          <section className="panel" aria-labelledby="help-search-settings">
            <h2 id="help-search-settings">Help article search</h2>
            <p className="muted">Used for the article suggestions employees see while describing a new ticket.</p>
            {([
              ['HYBRID', 'Hybrid (recommended)', 'Keyword and meaning-based search together, so "can\'t connect from home" finds a VPN article. New search text costs one Gemini call; repeated text is cached. Falls back to keywords at the usage limits.'],
              ['KEYWORD', 'Keyword only', 'Full-text search with typo tolerance: finds articles that share words with what was typed, with title matches ranked higher. No AI calls.'],
            ] as const).map(([value, label, help]) => (
              <label key={value} className="check-option settings-switch">
                <input
                  type="radio"
                  name="help-search-mode"
                  aria-label={label}
                  checked={current.helpSearchMode === value}
                  disabled={saving}
                  onChange={() => void save({ helpSearchMode: value })}
                />
                <span>
                  <strong>{label}</strong>
                  <br />
                  <span className="muted">{help}</span>
                </span>
              </label>
            ))}
          </section>
        </>
      )}
    </div>
  )
}
