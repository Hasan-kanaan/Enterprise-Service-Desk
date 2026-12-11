import '@/privacy.css'
import { useState } from 'react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from './TicketUI'
import { getApiErrorMessage } from '@/services/api'
import {
  getRetention,
  previewRetention,
  saveRetention,
  type RetentionField,
  type RetentionPeriods,
  type RetentionPreview,
  type RetentionSettings,
} from '@/services/privacy.service'

type Field = { key: RetentionField; label: string; help: string; optional?: string }
const fields: Field[] = [
  { key: 'anonymizeAfterDays', label: 'Anonymize closed tickets after', help: 'Removes the title, description, conversation, notes, form answers, attachments and who asked. Category, dates, response times, team and staff credit stay for reporting.' },
  { key: 'deleteAnonymizedAfterDays', label: 'Delete anonymized tickets after', help: 'Removes what is left. Must be longer than anonymizing.', optional: 'Never delete' },
  { key: 'attachmentDays', label: 'Remove attachments after', help: 'Counted from when the ticket closed.' },
  { key: 'auditSecurityDays', label: 'Keep security log entries for', help: 'Sign-ins, two-step sign-in and password events.' },
  { key: 'auditBusinessDays', label: 'Keep other audit log entries for', help: 'Administration and system changes.' },
  { key: 'autoEraseInactiveAfterDays', label: 'Erase deactivated accounts after', help: 'Counted from deactivation. Anyone with work still to hand over is skipped and listed on the admin home.', optional: 'Never erase automatically' },
]
const day = (value: string) => new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' })

/**
 * Retention periods. The super admin changes them; admins read them. A
 * shorter period waits 7 days so a mistake can be undone; the preview says
 * how much it would remove.
 */
export function RetentionSettingsPanel({ locked }: { locked: boolean }) {
  const [version, setVersion] = useState(0)
  const resource = useResource(getRetention, version)
  return (
    <section className="panel privacy-section" aria-labelledby="data-retention" id="data-retention">
      <h2 id="data-retention">Data retention</h2>
      {locked && <p className="muted small">Only the super admin can change these.</p>}
      {resource.loading && !resource.data ? (
        <LoadingState label="Loading retention..." variant="form" />
      ) : !resource.data ? (
        <ErrorState error={resource.error} onRetry={resource.reload} resourceName="retention settings" />
      ) : (
        <RetentionForm
          key={`${resource.data.updatedAt}-${version}`}
          settings={resource.data}
          locked={locked}
          onSaved={() => setVersion((value) => value + 1)}
        />
      )}
    </section>
  )
}

function RetentionForm({
  settings,
  locked,
  onSaved,
}: {
  settings: RetentionSettings
  locked: boolean
  onSaved: () => void
}) {
  const [draft, setDraft] = useState<Record<RetentionField, string>>(
    () =>
      Object.fromEntries(
        fields.map((f) => {
          const value = settings.pending[f.key]?.value ?? settings.periods[f.key]
          return [f.key, value === null ? '' : String(value)]
        }),
      ) as Record<RetentionField, string>,
  )
  const [preview, setPreview] = useState<RetentionPreview | null>(null)
  const [saving, setSaving] = useState(false)
  const value = (key: RetentionField) => (draft[key] === '' ? null : Number(draft[key]))
  const invalid = fields.filter((f) => {
    const v = value(f.key)
    if (v === null) return !f.optional
    return !Number.isInteger(v) || v < settings.minimums[f.key] || v > 3650
  })
  const effective = (key: RetentionField) => settings.pending[key]?.value ?? settings.periods[key]
  const changes = Object.fromEntries(
    fields.filter((f) => value(f.key) !== effective(f.key)).map((f) => [f.key, value(f.key)]),
  ) as Partial<RetentionPeriods>
  const changed = Object.keys(changes).length > 0
  const pending = Object.entries(settings.pending)
  return (
    <form
      className="settings-numbers"
      aria-label="Data retention"
      onSubmit={async (event) => {
        event.preventDefault()
        if (invalid.length || !changed) return
        setSaving(true)
        try {
          const saved = await saveRetention(changes)
          const waiting = Object.keys(saved.pending).length
          toast.success(
            waiting
              ? `Saved. Shorter periods start in ${saved.shorteningDelayDays} days; longer ones apply now.`
              : 'Saved. The change applies from the next daily run.',
          )
          onSaved()
        } catch (error) {
          toast.error(getApiErrorMessage(error, 'Could not save retention'))
        } finally {
          setSaving(false)
        }
      }}
    >
      {pending.length > 0 && (
        <div className="privacy-pending" role="status">
          <strong>Waiting to apply</strong>
          <ul className="privacy-list">
            {pending.map(([key, change]) => (
              <li key={key}>
                {fields.find((f) => f.key === key)?.label}{' '}
                {change.value === null ? 'off' : `${change.value} days`} from {day(change.effectiveAt)}
              </li>
            ))}
          </ul>
          {!locked && <span className="small muted">Set a value back to keep the current period.</span>}
        </div>
      )}
      {fields.map((f) => (
        <label key={f.key} className="field">
          {f.label}
          <span className="settings-number">
            <input
              type="number"
              inputMode="numeric"
              aria-label={f.label}
              min={settings.minimums[f.key]}
              max={3650}
              step={1}
              value={draft[f.key]}
              placeholder={f.optional}
              aria-invalid={invalid.includes(f)}
              disabled={saving || locked}
              onChange={(event) => {
                setPreview(null)
                setDraft({ ...draft, [f.key]: event.target.value })
              }}
            />
            <span className="muted">days</span>
          </span>
          <span className="small muted">
            {f.help} At least {settings.minimums[f.key]} days.
            {f.optional ? ` Leave empty for "${f.optional}".` : ''}
          </span>
        </label>
      ))}
      <p className="small muted">
        Fixed periods: sign-in challenges {settings.fixed.mfaChallengeDays} day, refresh tokens{' '}
        {settings.fixed.refreshTokenDays} days, sessions {settings.fixed.sessionDays} days, notifications{' '}
        {settings.fixed.notificationDays} days, audit network addresses {settings.fixed.auditIpDays} days.
        {settings.lastRunAt ? ` Last run: ${new Date(settings.lastRunAt).toLocaleString()}.` : ' Not run yet.'} Runs
        daily an hour after the backup.
      </p>
      {preview && (
        <p className="privacy-pending" role="status">
          On {day(preview.on)}: {preview.ticketsAnonymized} tickets anonymized, {preview.ticketsDeleted} deleted and{' '}
          {preview.attachmentsRemoved} attachments removed.
        </p>
      )}
      {!locked && (
        <div className="button-row">
          <button
            type="button"
            className="button secondary"
            disabled={saving || !!invalid.length || !changed}
            onClick={() =>
              void previewRetention(changes)
                .then(setPreview)
                .catch((error: unknown) => toast.error(getApiErrorMessage(error, 'Could not preview')))
            }
          >
            Preview
          </button>
          <button className="button primary" disabled={saving || !!invalid.length || !changed}>
            Save data retention
          </button>
        </div>
      )}
    </form>
  )
}
