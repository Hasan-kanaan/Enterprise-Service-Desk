import { formatDate } from '@/types/ticketPresentation'
import { useState } from 'react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from './TicketUI'
import { NumberSetting, SettingsSection } from './settings/SettingsUI'
import { Notice } from './patterns/Notice'
import { Card } from './ui/card'
import { Button } from './ui/button'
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
const ticketFields: Field[] = [
  { key: 'anonymizeAfterDays', label: 'Anonymize closed tickets after', help: 'Removes the text, files and who asked. Category, dates, team and staff credit stay for reports.' },
  { key: 'deleteAnonymizedAfterDays', label: 'Delete anonymized tickets after', help: 'Must be longer than anonymizing.', optional: 'Empty means never.' },
  { key: 'attachmentDays', label: 'Remove attachments after', help: 'Files only. The conversation stays.' },
]
const otherFields: Field[] = [
  { key: 'auditSecurityDays', label: 'Keep security log entries for', help: 'Sign-ins, two-step sign-in and password events.' },
  { key: 'auditBusinessDays', label: 'Keep other audit log entries for', help: 'Administration and system changes.' },
  { key: 'autoEraseInactiveAfterDays', label: 'Erase deactivated accounts after', help: 'Skips anyone with work to hand over.', optional: 'Empty means never.' },
  { key: 'assistantConversationDays', label: 'Delete assistant messages after', help: 'At most 365 days, and never longer than anonymizing. Tickets already created stay.' },
]
const fields = [...ticketFields, ...otherFields]
const day = (value: string) => new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' })
const maximumOf = (key: RetentionField) => (key === 'assistantConversationDays' ? 365 : 3650)

export function RetentionSettingsPanel({ locked }: { locked: boolean }) {
  const [version, setVersion] = useState(0)
  const resource = useResource(getRetention, version)
  if (!resource.data)
    return (
      <SettingsSection id="data-retention" title="Data retention">
        {resource.loading ? (
          <LoadingState label="Loading retention..." variant="form" />
        ) : (
          <ErrorState error={resource.error} onRetry={resource.reload} resourceName="retention settings" />
        )}
      </SettingsSection>
    )
  return (
    <RetentionForm
      key={`${resource.data.updatedAt}-${version}`}
      settings={resource.data}
      locked={locked}
      onSaved={() => setVersion((value) => value + 1)}
    />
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
    const problemOf = (f: Field) => {
    const v = value(f.key)
    if (v === null) return f.optional ? '' : 'Enter a number of days.'
    if (!Number.isInteger(v) || v < settings.minimums[f.key] || v > maximumOf(f.key))
      return `Enter a whole number from ${settings.minimums[f.key]} to ${maximumOf(f.key)}.`
    const anonymize = value('anonymizeAfterDays')
    if (f.key === 'assistantConversationDays' && anonymize !== null && v > anonymize)
      return `Can't be longer than anonymizing (${anonymize} days).`
    if (f.key === 'deleteAnonymizedAfterDays' && anonymize !== null && v <= anonymize)
      return `Must be longer than anonymizing (${anonymize} days).`
    return ''
  }
  const invalid = fields.filter((f) => problemOf(f))
  const effective = (key: RetentionField) => settings.pending[key]?.value ?? settings.periods[key]
  const changes = Object.fromEntries(
    fields.filter((f) => value(f.key) !== effective(f.key)).map((f) => [f.key, value(f.key)]),
  ) as Partial<RetentionPeriods>
  const changed = Object.keys(changes).length > 0
  const pending = Object.entries(settings.pending)
  const row = (f: Field) => (
    <NumberSetting
      key={f.key}
      label={f.label}
      unit="days"
      hint={[f.help, f.optional, `At least ${settings.minimums[f.key]}.`].filter(Boolean).join(' ')}
      type="number"
      inputMode="numeric"
      min={settings.minimums[f.key]}
      max={maximumOf(f.key)}
      step={1}
      value={draft[f.key]}
      aria-invalid={invalid.includes(f)}
      error={problemOf(f) || undefined}
      disabled={saving || locked}
      onChange={(event) => {
        setPreview(null)
        setDraft({ ...draft, [f.key]: event.target.value })
      }}
    />
  )
  return (
    <form
      id="data-retention"
      aria-label="Data retention"
      className="grid gap-5"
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
        <Notice
          tone="warning"
          role="status"
          title="Waiting to apply"
          items={pending.map(
            ([key, change]) =>
              `${fields.find((f) => f.key === key)?.label} ${change.value === null ? 'off' : `${change.value} days`} from ${day(change.effectiveAt)}`,
          )}
        >
          {!locked && 'Set a value back to keep the current period.'}
        </Notice>
      )}
      <SettingsSection id="ticket-retention" title="Tickets" description="Counted from when the ticket closes." locked={locked}>
        <div>{ticketFields.map(row)}</div>
      </SettingsSection>
      <SettingsSection id="other-retention" title="Logs, accounts and assistant" locked={locked}>
        <div>{otherFields.map(row)}</div>
      </SettingsSection>
      {preview && (
        <Notice tone="info" role="status" title={`If you save this, on ${day(preview.on)}`}>
          {preview.ticketsAnonymized} tickets anonymized, {preview.ticketsDeleted} deleted, {preview.attachmentsRemoved} attachments removed,{' '}
          {preview.assistantMessagesDeleted} assistant messages and {preview.assistantConversationsDeleted} assistant conversations deleted.
        </Notice>
      )}
      {!locked && (
        <Card className="flex-row flex-wrap items-center gap-2 px-6 max-sm:px-4 py-3">
          <span className="mr-auto text-small text-muted-foreground">Shorter periods wait 7 days, so a mistake can be undone.</span>
          <Button
            type="button"
            variant="secondary"
            disabled={saving || !!invalid.length || !changed}
            onClick={() =>
              void previewRetention(changes)
                .then(setPreview)
                .catch((error: unknown) => toast.error(getApiErrorMessage(error, 'Could not preview')))
            }
          >
            Preview
          </Button>
          <Button type="submit" disabled={saving || !!invalid.length || !changed}>
            Save data retention
          </Button>
        </Card>
      )}
      <p className="m-0 text-caption text-muted-foreground">
        Fixed: sign-in challenges {settings.fixed.mfaChallengeDays} day, refresh tokens {settings.fixed.refreshTokenDays} days, sessions{' '}
        {settings.fixed.sessionDays} days, notifications {settings.fixed.notificationDays} days, network addresses in the audit log{' '}
        {settings.fixed.auditIpDays} days. Runs daily, an hour after the backup.
        {settings.lastRunAt ? ` Last run: ${formatDate(settings.lastRunAt, true)}.` : ' Not run yet.'}
      </p>
    </form>
  )
}
