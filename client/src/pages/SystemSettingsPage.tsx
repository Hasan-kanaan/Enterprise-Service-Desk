import '@/help.css'
import { useState } from 'react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { useAppSelector } from '@/hooks/storeHooks'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { getApiErrorMessage } from '@/services/api'
import {
  getSystemSettings,
  saveSettings,
  type FeatureKey,
  type SlaSettings,
  type SystemSettings,
} from '@/services/settings.service'
import { ResponseTargetSettings } from '@/components/ResponseTargetSettings'
import { RetentionSettingsPanel } from '@/components/RetentionSettingsPanel'

const aiSwitches: { key: FeatureKey; label: string; help: string }[] = [
  { key: 'aiDraftAssistance', label: 'AI assistance on new tickets', help: 'Employees can have AI suggest the category, tags and who is affected from their description.' },
  { key: 'aiVoiceDictation', label: 'Voice dictation', help: 'Employees can describe a problem by voice. The browser transcribes it (Chrome, Edge, Safari); no AI cost.' },
  { key: 'aiRoutingSuggestions', label: 'AI routing suggestions', help: 'Managers can ask AI for category, priority, team and agent suggestions.' },
  { key: 'aiKnowledgeSuggestions', label: 'AI solution suggestions', help: 'Agents and managers can ask AI for a suggested fix based on company knowledge.' },
]

type NumberKey = Exclude<
  keyof SystemSettings,
  | FeatureKey
  | 'helpSearchMode'
  | 'backupEnabled'
  | 'backupTimeMinute'
  | 'privacyContactName'
  | 'privacyContactEmail'
  | MfaRoleKey
  | keyof SlaSettings
>
type MfaRoleKey = 'mfaRequiredManagers' | 'mfaRequiredAgents' | 'mfaRequiredEmployees'
const mfaRoles: { key: MfaRoleKey; label: string }[] = [
  { key: 'mfaRequiredManagers', label: 'Managers' },
  { key: 'mfaRequiredAgents', label: 'Agents' },
  { key: 'mfaRequiredEmployees', label: 'Employees' },
]
type NumberField = { key: NumberKey; label: string; unit: string; min: number; max: number; help: string }

const ticketTimings: NumberField[] = [
  { key: 'autoCloseAfterHours', label: 'Close resolved tickets after', unit: 'hours', min: 1, max: 8760, help: 'If the requester does not reopen a resolved ticket, it closes automatically.' },
  { key: 'autoCloseWarningHours', label: 'Warn before closing', unit: 'hours', min: 1, max: 8760, help: 'The requester is reminded this long before automatic closing (at most half the closing time).' },
  { key: 'waitingAutoCloseAfterHours', label: 'Close tickets with no requester reply after', unit: 'hours', min: 0, max: 8760, help: 'For tickets waiting on the requester. 0 turns this off.' },
  { key: 'waitingReminderAfterHours', label: '"Waiting on you" reminder every', unit: 'hours', min: 1, max: 8760, help: 'Reminds the requester that a ticket needs their reply.' },
  { key: 'waitingReminderMax', label: 'Reminders per wait', unit: 'reminders', min: 0, max: 10, help: '0 turns reminders off.' },
  { key: 'staleTicketDays', label: 'Flag tickets with no activity after', unit: 'days', min: 0, max: 365, help: 'Support work lists mark active tickets nobody has worked on for this long, even if they are on time. Waiting on the requester does not count. 0 turns this off.' },
  { key: 'slaManagerEscalationHours', label: 'Escalate overdue tickets to the manager after', unit: 'hours', min: 0, max: 8760, help: "When a ticket misses its response target, its team lead is told right away. If it is still overdue this long after, its responsible manager is told too (straight away when the team has no lead). 0 tells both at once." },
]
const approvalTimings: NumberField[] = [
  { key: 'approvalReminderHours', label: 'Remind approvers every', unit: 'hours', min: 1, max: 8760, help: 'For requests in categories that need line manager approval.' },
  { key: 'approvalReminderMax', label: 'Reminders per approver', unit: 'reminders', min: 0, max: 10, help: '0 turns reminders off.' },
  { key: 'approvalEscalationDays', label: 'Pass undecided approvals up after', unit: 'days', min: 1, max: 365, help: "The approver's own primary line manager is asked too. With nobody above, the requester is told it is still waiting." },
]
const emailTimings: NumberField[] = [
  { key: 'notificationEmailDelaySeconds', label: 'Email notifications after', unit: 'seconds', min: 0, max: 86400, help: 'Grace period: notifications already read in the app are not emailed.' },
]
const exportLimits: NumberField[] = [
  { key: 'ticketExportMaxTickets', label: 'Most tickets in one export', unit: 'tickets', min: 100, max: 100000, help: 'An all-tickets export that matches more is refused; people narrow the filters and export in parts.' },
]
const searchLimits: NumberField[] = [
  { key: 'helpSearchHourlyLimit', label: 'New AI searches per person', unit: 'per hour', min: 0, max: 1000, help: 'Text already searched (by anyone) is cached and does not count. Past the limit, suggestions use keywords.' },
  { key: 'helpSearchDailyLimit', label: 'New AI searches for everyone', unit: 'per day', min: 0, max: 100000, help: 'Caps Gemini use per day. Past the cap, suggestions use keywords.' },
]

/**
 * Settings, applied immediately with no restart. Admins change the business
 * rules (response targets, business hours, ticket timing); the technical
 * settings (AI, search, email) are the super admin's and read-only for them.
 */
export function SystemSettingsPage() {
  const role = useAppSelector((state) => state.auth.user?.role)
  const locked = role !== 'SUPER_ADMIN'
  const resource = useResource(getSystemSettings)
  const [saving, setSaving] = useState(false)
  const [settings, setSettings] = useState<SystemSettings | null>(null)
  const current = settings ?? resource.data
  const save = async (changes: Partial<SystemSettings>) => {
    setSaving(true)
    try {
      setSettings(await saveSettings(changes))
      toast.success('Saved. The change applies right away.')
      return true
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not save the setting'))
      return false
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="settings-page">
      <header className="page-heading">
        <div>
          <h1>{locked ? 'Business settings' : 'System settings'}</h1>
          <p className="muted">
            Changes apply immediately, with no restart.{' '}
            {locked
              ? 'AI, search, email and backup settings are shown for reference; only the super admin can change them.'
              : 'Disabled AI features show "Disabled by administration".'}
          </p>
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
            {locked && <p className="muted small">Only the super admin can change these.</p>}
            {aiSwitches.map(({ key, label, help }) => (
              <label key={key} className="check-option settings-switch">
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={label}
                  checked={current[key]}
                  disabled={saving || locked}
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
                  disabled={saving || locked}
                  onChange={() => void save({ helpSearchMode: value })}
                />
                <span>
                  <strong>{label}</strong>
                  <br />
                  <span className="muted">{help}</span>
                </span>
              </label>
            ))}
            <NumberSettings
              title="Search limits"
              fields={searchLimits}
              values={current}
              saving={saving}
              locked={locked}
              onSave={save}
            />
          </section>
          <section className="panel" aria-labelledby="response-target-settings">
            <h2 id="response-target-settings">Priority &amp; response targets</h2>
            <ResponseTargetSettings
              key={JSON.stringify(current.businessDays) + current.businessTimezone}
              values={current}
              saving={saving}
              onSave={save}
            />
          </section>
          <section className="panel" aria-labelledby="ticket-timing-settings">
            <h2 id="ticket-timing-settings">Ticket timing</h2>
            <NumberSettings
              title="Ticket timing"
              fields={ticketTimings}
              values={current}
              saving={saving}
              onSave={save}
            />
            <NumberSettings
              title="Approval timing"
              fields={approvalTimings}
              values={current}
              saving={saving}
              onSave={save}
            />
          </section>
          <section className="panel" aria-labelledby="mfa-settings">
            <h2 id="mfa-settings">Two-step sign-in</h2>
            <p className="muted small">
              Admins and the super admin always need it. Ticking a role applies at once: people in it without an
              authenticator must set one up before they can continue. Unticking never removes a set-up authenticator.
              You can also require it for one person from Accounts.
            </p>
            {mfaRoles.map(({ key, label }) => (
              <label key={key} className="check-option settings-switch">
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={`Require two-step sign-in for ${label.toLowerCase()}`}
                  checked={current[key]}
                  disabled={saving}
                  onChange={(event) => void save({ [key]: event.target.checked })}
                />
                <span><strong>Require for {label.toLowerCase()}</strong></span>
              </label>
            ))}
          </section>
          <section className="panel" aria-labelledby="email-settings">
            <h2 id="email-settings">Email</h2>
            {locked && <p className="muted small">Only the super admin can change this.</p>}
            <NumberSettings
              title="Email timing"
              fields={emailTimings}
              values={current}
              saving={saving}
              locked={locked}
              onSave={save}
            />
          </section>
          <section className="panel" aria-labelledby="backup-settings">
            <h2 id="backup-settings">Database backup</h2>
            {locked && <p className="muted small">Only the super admin can change these.</p>}
            <label className="check-option settings-switch">
              <input
                type="checkbox"
                role="switch"
                aria-label="Daily database backup"
                checked={current.backupEnabled}
                disabled={saving || locked}
                onChange={(event) => void save({ backupEnabled: event.target.checked })}
              />
              <span>
                <strong>Daily database backup</strong>
                <br />
                <span className="muted">
                  An encrypted copy of the database is stored every day (Sundays in weekly/). Files and attachments are
                  not included. System health shows the result.
                </span>
              </span>
            </label>
            <BackupTime
              key={current.backupTimeMinute}
              minute={current.backupTimeMinute}
              timezone={current.businessTimezone}
              saving={saving}
              locked={locked}
              onSave={(backupTimeMinute) => save({ backupTimeMinute })}
            />
          </section>
          <section className="panel" aria-labelledby="privacy-settings">
            <h2 id="privacy-settings">Privacy</h2>
            <PrivacyContact
              key={`${current.privacyContactName}|${current.privacyContactEmail}`}
              name={current.privacyContactName}
              email={current.privacyContactEmail}
              saving={saving}
              onSave={save}
            />
            {locked && <p className="muted small">Only the super admin can change the export limit.</p>}
            <NumberSettings
              title="Export limit"
              fields={exportLimits}
              values={current}
              saving={saving}
              locked={locked}
              onSave={save}
            />
          </section>
          <RetentionSettingsPanel locked={locked} />
        </>
      )}
    </div>
  )
}

/** Named on the public privacy notice as the person to contact. */
function PrivacyContact({
  name,
  email,
  saving,
  onSave,
}: {
  name: string | null
  email: string | null
  saving: boolean
  onSave: (changes: Partial<SystemSettings>) => Promise<boolean>
}) {
  const [draftName, setDraftName] = useState(name ?? '')
  const [draftEmail, setDraftEmail] = useState(email ?? '')
  const changed = draftName.trim() !== (name ?? '') || draftEmail.trim() !== (email ?? '')
  return (
    <form
      className="settings-numbers"
      aria-label="Privacy contact"
      onSubmit={(event) => {
        event.preventDefault()
        if (changed)
          void onSave({ privacyContactName: draftName.trim(), privacyContactEmail: draftEmail.trim() })
      }}
    >
      <label className="field">
        Privacy contact name
        <input value={draftName} maxLength={100} disabled={saving} onChange={(event) => setDraftName(event.target.value)} />
      </label>
      <label className="field">
        Privacy contact email
        <input
          type="email"
          value={draftEmail}
          maxLength={254}
          disabled={saving}
          onChange={(event) => setDraftEmail(event.target.value)}
        />
        <span className="small muted">
          Shown on the public <a href="/privacy">privacy notice</a> for questions and requests about personal data.
        </span>
      </label>
      <button className="button primary" disabled={saving || !changed}>
        Save privacy contact
      </button>
    </form>
  )
}

function BackupTime({
  minute,
  timezone,
  saving,
  locked,
  onSave,
}: {
  minute: number
  timezone: string
  saving: boolean
  locked: boolean
  onSave: (minute: number) => Promise<boolean>
}) {
  const asText = (value: number) =>
    `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
  const [draft, setDraft] = useState(asText(minute))
  const match = /^(\d{2}):(\d{2})$/.exec(draft)
  const value = match ? Number(match[1]) * 60 + Number(match[2]) : null
  return (
    <form
      className="settings-numbers"
      aria-label="Backup time"
      onSubmit={(event) => {
        event.preventDefault()
        if (value !== null && value !== minute) void onSave(value)
      }}
    >
      <label className="field">
        Start the backup at
        <span className="settings-number">
          <input
            type="time"
            aria-label="Start the backup at"
            value={draft}
            required
            disabled={saving || locked}
            onChange={(event) => setDraft(event.target.value)}
          />
          <span className="muted">{timezone}</span>
        </span>
        <span className="small muted">In the business time zone. Pick a quiet hour.</span>
      </label>
      {!locked && (
        <button className="button primary" disabled={saving || value === null || value === minute}>
          Save backup time
        </button>
      )}
    </form>
  )
}

function NumberSettings({
  title,
  fields,
  values,
  saving,
  locked = false,
  onSave,
}: {
  title: string
  fields: NumberField[]
  values: SystemSettings
  saving: boolean
  /** Shown read-only: the super admin's to change. */
  locked?: boolean
  onSave: (changes: Partial<SystemSettings>) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, String(values[f.key])])),
  )
  const invalid = fields.filter((f) => {
    const value = Number(draft[f.key])
    return draft[f.key] === '' || !Number.isInteger(value) || value < f.min || value > f.max
  })
  const changed = fields.filter((f) => Number(draft[f.key]) !== values[f.key])
  return (
    <form
      className="settings-numbers"
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault()
        if (invalid.length || !changed.length) return
        void onSave(Object.fromEntries(changed.map((f) => [f.key, Number(draft[f.key])])))
      }}
    >
      {fields.map((f) => (
        <label key={f.key} className="field">
          {f.label}
          <span className="settings-number">
            <input
              type="number"
              inputMode="numeric"
              aria-label={f.label}
              min={f.min}
              max={f.max}
              step={1}
              value={draft[f.key]}
              aria-invalid={invalid.includes(f)}
              disabled={saving || locked}
              onChange={(event) => setDraft({ ...draft, [f.key]: event.target.value })}
            />
            <span className="muted">{f.unit}</span>
          </span>
          <span className="small muted">
            {f.help} Allowed: {f.min}–{f.max}.
          </span>
        </label>
      ))}
      {!locked && (
        <button className="button primary" disabled={saving || !!invalid.length || !changed.length}>
          Save {title.toLowerCase()}
        </button>
      )}
    </form>
  )
}
