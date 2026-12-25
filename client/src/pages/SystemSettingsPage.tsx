import { useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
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
import {
  NumberSetting,
  SettingRow,
  SettingsBlock,
  SettingsFooter,
  SettingsNav,
  SettingsSection,
} from '@/components/settings/SettingsUI'
import { PageHeader } from '@/components/patterns/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { AdminDialog } from '@/components/AdminDialog'
import { ConfirmText } from '@/components/patterns/ConfirmText'
import { RadioCards } from '@/components/patterns/RadioCards'
import { MfaSignOutImpact } from '@/components/MfaSignOutImpact'
import type { MfaOptionalRole } from '@/services/mfa.service'

const aiSwitches: { key: FeatureKey; label: string; help: string }[] = [
  { key: 'aiVoiceDictation', label: 'Voice dictation', help: 'Employees describe issues by voice. Transcribed in the browser, no AI cost.' },
  { key: 'aiKnowledgeSuggestions', label: 'AI solution suggestions', help: 'Suggests fixes from company knowledge to agents and managers.' },
  { key: 'aiAgent', label: 'Assistant chat', help: 'Everyone can chat with an assistant that finds help articles, checks their requests and prepares new requests for them to confirm.' },
]

type NumberKey = Exclude<
  keyof SystemSettings,
  | FeatureKey
  | 'helpSearchMode'
  | 'backupEnabled'
  | 'backupTimeMinute'
  | 'privacyContactName'
  | 'privacyContactEmail'
  | 'allowedEmailDomains'
  | MfaRoleKey
  | keyof SlaSettings
>
type MfaRoleKey = 'mfaRequiredManagers' | 'mfaRequiredAgents' | 'mfaRequiredEmployees'
const searchModes = [
  { value: 'HYBRID' as const, label: 'Hybrid', badge: <Badge tone="info">Recommended</Badge>, description: 'Keywords plus meaning. New searches use Gemini, and keywords at the limit.' },
  { value: 'KEYWORD' as const, label: 'Keyword only', description: 'Forgives typing mistakes. No AI calls.' },
]
const mfaRoles: { key: MfaRoleKey; label: string; role: MfaOptionalRole }[] = [
  { key: 'mfaRequiredManagers', label: 'Managers', role: 'MANAGER' },
  { key: 'mfaRequiredAgents', label: 'Agents', role: 'AGENT' },
  { key: 'mfaRequiredEmployees', label: 'Employees', role: 'EMPLOYEE' },
]
type NumberField = {
  key: NumberKey
  label: string
  unit: string
  min: number
  max: number
  help: string
  zeroTurnsOff?: boolean
}
type Draft = Record<string, string>

const rangeOf = (f: NumberField) => `${f.min.toLocaleString()} to ${f.max.toLocaleString()}`
function rangeProblem(f: NumberField, draft: Draft) {
  const value = Number(draft[f.key])
  const valid =
    draft[f.key].trim() !== '' &&
    Number.isInteger(value) &&
    ((f.zeroTurnsOff && value === 0) || (value >= f.min && value <= f.max))
  if (valid) return undefined
  return f.zeroTurnsOff
    ? `Enter 0 to turn this off, or a whole number from ${rangeOf(f)}.`
    : `Enter a whole number from ${rangeOf(f)}.`
}
function warningProblem(f: NumberField, draft: Draft) {
  if (f.key !== 'autoCloseWarningHours') return undefined
  for (const closing of closingTimings) {
    if (closing.key !== 'autoCloseAfterHours' && closing.key !== 'waitingAutoCloseAfterHours') continue
    const hours = Number(draft[closing.key])
    if (rangeProblem(closing, draft) || hours === 0) continue
    if (Number(draft[f.key]) * 2 > hours)
      return `At most half of "${closing.label}": ${Math.floor(hours / 2).toLocaleString()} or less.`
  }
  return undefined
}

const closingTimings: NumberField[] = [
  { key: 'autoCloseAfterHours', label: 'Close resolved tickets after', unit: 'hours', min: 2, max: 8760, help: 'If the requester doesn’t reopen it.' },
  { key: 'waitingAutoCloseAfterHours', label: 'Close tickets with no requester reply after', unit: 'hours', min: 2, max: 8760, zeroTurnsOff: true, help: 'While waiting on the requester. 0 turns this off.' },
  { key: 'autoCloseWarningHours', label: 'Warn before closing', unit: 'hours', min: 1, max: 8760, help: 'At most half of each closing time.' },
  { key: 'waitingReminderAfterHours', label: 'Remind the requester every', unit: 'hours', min: 1, max: 8760, help: 'While a ticket waits for their reply.' },
  { key: 'waitingReminderMax', label: 'Reminders per wait', unit: 'reminders', min: 0, max: 10, help: '0 turns reminders off.' },
]
const quietTimings: NumberField[] = [
  { key: 'staleTicketDays', label: 'Flag tickets with no activity after', unit: 'days', min: 0, max: 365, help: 'Waiting on the requester doesn’t count. 0 turns this off.' },
]
const approvalTimings: NumberField[] = [
  { key: 'approvalReminderHours', label: 'Remind approvers every', unit: 'hours', min: 1, max: 8760, help: '' },
  { key: 'approvalReminderMax', label: 'Reminders per approver', unit: 'reminders', min: 0, max: 10, help: '0 turns reminders off.' },
  { key: 'approvalEscalationDays', label: 'Pass undecided approvals up after', unit: 'days', min: 1, max: 365, help: 'Their own primary line manager is asked too. With nobody above, the requester is told it’s still waiting.' },
]
const emailTimings: NumberField[] = [
  { key: 'notificationEmailDelaySeconds', label: 'Send emails after', unit: 'seconds', min: 0, max: 86400, help: '' },
]
const exportLimits: NumberField[] = [
  { key: 'ticketExportMaxTickets', label: 'Most tickets in one export', unit: 'tickets', min: 100, max: 100000, help: '' },
]
const searchLimits: NumberField[] = [
  { key: 'helpSearchHourlyLimit', label: 'New AI searches per person', unit: 'per hour', min: 0, max: 1000, help: 'Repeated searches don’t count. Past the limit, suggestions use keywords.' },
  { key: 'helpSearchDailyLimit', label: 'New AI searches for everyone', unit: 'per day', min: 0, max: 100000, help: 'Past the limit, suggestions use keywords.' },
]

const sections = [
  ['ai-settings', 'AI features'],
  ['help-search-settings', 'Article search'],
  ['response-target-settings', 'Response targets'],
  ['business-hours', 'Business hours'],
  ['ticket-timing-settings', 'Ticket timing'],
  ['account-settings', 'New accounts'],
  ['mfa-settings', 'Two-step sign-in'],
  ['email-settings', 'Email'],
  ['backup-settings', 'Backup'],
  ['privacy-settings', 'Privacy'],
  ['data-retention', 'Data retention'],
] as const

export function SystemSettingsPage() {
  const role = useAppSelector((state) => state.auth.user?.role)
  const locked = role !== 'SUPER_ADMIN'
  const { hash } = useLocation()
  const active = sections.find(([id]) => `#${id}` === hash)?.[0] ?? sections[0][0]
  const resource = useResource(getSystemSettings)
  const [saving, setSaving] = useState(false)
  const [settings, setSettings] = useState<SystemSettings | null>(null)
  const [requiringRole, setRequiringRole] = useState<(typeof mfaRoles)[number] | null>(null)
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
    <div className="settings-page grid gap-6">
      <PageHeader
        title={locked ? 'Business settings' : 'System settings'}
        description="Changes apply right away, no restart needed."
      />
      {!current && resource.loading ? (
        <LoadingState label="Loading settings..." />
      ) : !current ? (
        <ErrorState error={resource.error} onRetry={resource.reload} resourceName="settings" />
      ) : (
        <div className="grid items-start gap-8 lg:grid-cols-[200px_minmax(0,1fr)]">
          <SettingsNav sections={sections} active={active} />
          <div className="grid min-w-0 max-w-[880px] gap-5">
            <Shown when={active === 'ai-settings'}>
              <SettingsSection id="ai-settings" title="AI features" description="A feature that is off shows “Disabled by administration”." locked={locked}>
                {aiSwitches.map(({ key, label, help }) => (
                  <SettingRow key={key} title={label} description={help}>
                    <Switch
                      aria-label={label}
                      checked={current[key]}
                      disabled={saving || locked}
                      onCheckedChange={(checked) => void save({ [key]: checked })}
                    />
                  </SettingRow>
                ))}
              </SettingsSection>
            </Shown>
            <Shown when={active === 'help-search-settings'}>
              <SettingsSection id="help-search-settings" title="Help article search" description="Suggestions employees see while writing a ticket." locked={locked}>
                <SettingsBlock>
                  <RadioCards
                    legend="Search mode"
                    className="sm:grid-cols-2"
                    value={current.helpSearchMode}
                    options={searchModes}
                    disabled={saving || locked}
                    onChange={(helpSearchMode) => void save({ helpSearchMode })}
                  />
                </SettingsBlock>
              </SettingsSection>
              <NumberSettings
                id="search-limits"
                title="AI search limits"
                saveLabel="Save search limits"
                fields={searchLimits}
                values={current}
                saving={saving}
                locked={locked}
                onSave={save}
              />
            </Shown>
            <Shown when={active === 'response-target-settings'}>
              <SettingsSection
                id="response-target-settings"
                title="Priority and response targets"
                description="Counted in business hours. Waiting on the requester pauses resolution only."
              >
                <ResponseTargetSettings
                  key={`${current.businessDays}|${current.businessDayStartMinute}|${current.businessDayEndMinute}|${current.businessTimezone}`}
                  part="targets"
                  values={current}
                  saving={saving}
                  onSave={save}
                />
              </SettingsSection>
            </Shown>
            <Shown when={active === 'business-hours'}>
              <SettingsSection id="business-hours" title="Business hours" description="Response targets count only in these hours.">
                <ResponseTargetSettings
                  key={`${current.businessDays}|${current.businessTimezone}`}
                  part="hours"
                  values={current}
                  saving={saving}
                  onSave={save}
                />
              </SettingsSection>
            </Shown>
            <Shown when={active === 'ticket-timing-settings'}>
              <NumberSettings
                id="ticket-timing-settings"
                title="Closing and reminders"
                description="Tickets that nobody answers, and reminders to requesters."
                fields={closingTimings}
                values={current}
                saving={saving}
                onSave={save}
              />
              <NumberSettings
                id="quiet-ticket-settings"
                title="Quiet tickets"
                description="Open tickets nobody has worked on for a while."
                fields={quietTimings}
                values={current}
                saving={saving}
                onSave={save}
              />
              <NumberSettings
                id="approval-timing-settings"
                title="Approvals"
                description="For categories that need a line manager’s approval."
                fields={approvalTimings}
                values={current}
                saving={saving}
                onSave={save}
              />
            </Shown>
            <Shown when={active === 'account-settings'}>
              <SettingsSection
                id="account-settings"
                title="New accounts"
                description="Which email addresses can get an account. Existing accounts keep working."
                locked={locked}
              >
                <CompanyDomains
                  key={(current.allowedEmailDomains ?? []).join()}
                  domains={current.allowedEmailDomains ?? []}
                  saving={saving}
                  locked={locked}
                  onSave={save}
                />
              </SettingsSection>
            </Shown>
            <Shown when={active === 'mfa-settings'}>
              <SettingsSection id="mfa-settings" title="Two-step sign-in" description="Admins and the super admin always need it.">
                {mfaRoles.map(({ key, label }) => (
                  <SettingRow
                    key={key}
                    title={`Require for ${label.toLowerCase()}`}
                    description="Anyone without an authenticator sets one up before they continue."
                  >
                    <Switch
                      aria-label={`Require two-step sign-in for ${label.toLowerCase()}`}
                      checked={current[key]}
                      disabled={saving}
                      onCheckedChange={(checked) =>
                        checked ? setRequiringRole(mfaRoles.find((entry) => entry.key === key) ?? null) : void save({ [key]: false })
                      }
                    />
                  </SettingRow>
                ))}
              </SettingsSection>
              <p className="m-0 text-caption text-muted-foreground">
                To require it for one person, use <Link to="/admin/accounts">Accounts</Link>. Turning a role off never removes an authenticator.
              </p>
            </Shown>
            <Shown when={active === 'email-settings'}>
              <NumberSettings
                id="email-settings"
                title="Email"
                description="Notifications already read in the app are not emailed."
                saveLabel="Save email timing"
                fields={emailTimings}
                values={current}
                saving={saving}
                locked={locked}
                onSave={save}
              />
            </Shown>
            <Shown when={active === 'backup-settings'}>
              <SettingsSection id="backup-settings" title="Database backup" description="System health shows the result of each run." locked={locked}>
                <div>
                  <SettingRow title="Daily backup" description="An encrypted copy every day. Files and attachments are not included.">
                    <Switch
                      aria-label="Daily database backup"
                      checked={current.backupEnabled}
                      disabled={saving || locked}
                      onCheckedChange={(checked) => void save({ backupEnabled: checked })}
                    />
                  </SettingRow>
                </div>
                <BackupTime
                  key={current.backupTimeMinute}
                  minute={current.backupTimeMinute}
                  timezone={current.businessTimezone}
                  saving={saving}
                  locked={locked}
                  onSave={(backupTimeMinute) => save({ backupTimeMinute })}
                />
              </SettingsSection>
            </Shown>
            <Shown when={active === 'privacy-settings'}>
              <SettingsSection
                id="privacy-settings"
                title="Privacy contact"
                description={<>Shown on the public <a href="/privacy">privacy notice</a>.</>}
              >
                <PrivacyContact
                  key={`${current.privacyContactName}|${current.privacyContactEmail}`}
                  name={current.privacyContactName}
                  email={current.privacyContactEmail}
                  saving={saving}
                  onSave={save}
                />
              </SettingsSection>
              <NumberSettings
                id="export-limit"
                title="Export limit"
                description="Larger exports are refused. People narrow the filters and export in parts."
                fields={exportLimits}
                values={current}
                saving={saving}
                locked={locked}
                onSave={save}
              />
            </Shown>
            <Shown when={active === 'data-retention'}>
              <RetentionSettingsPanel locked={locked} />
            </Shown>
          </div>
        </div>
      )}
      {requiringRole && (
        <AdminDialog
          size="confirm"
          title={`Require two-step sign-in for ${requiringRole.label.toLowerCase()}?`}
          submitLabel="Require"
          onClose={() => setRequiringRole(null)}
          onDone={() => {
            toast.success('Saved. The change applies right away.')
            setRequiringRole(null)
          }}
          submit={async () => setSettings(await saveSettings({ [requiringRole.key]: true }))}
        >
          <ConfirmText>
            <MfaSignOutImpact role={requiringRole.role} />
            They must set up an authenticator before they can continue. {requiringRole.label} who already use it stay signed in.
          </ConfirmText>
        </AdminDialog>
      )}
    </div>
  )
}

function Shown({ when, children }: { when: boolean; children: ReactNode }) {
  return <div hidden={!when} className={when ? 'grid gap-5' : undefined}>{children}</div>
}

function CompanyDomains({
  domains,
  saving,
  locked,
  onSave,
}: {
  domains: string[]
  saving: boolean
  locked: boolean
  onSave: (changes: Partial<SystemSettings>) => Promise<boolean>
}) {
  const [draft, setDraft] = useState(domains.join(', '))
  const next = draft
    .split(/[\s,;]+/)
    .map((item) => item.replace(/^@/, '').toLowerCase())
    .filter(Boolean)
  const changed = next.join() !== domains.join()
  return (
    <form
      aria-label="Company email domains"
      onSubmit={(event) => {
        event.preventDefault()
        if (changed) void onSave({ allowedEmailDomains: next })
      }}
    >
      <SettingsBlock>
        <div className="grid gap-1.5">
          <label htmlFor="company-domains" className="text-label font-medium">Company email domains</label>
          <Input
            id="company-domains"
            aria-describedby="company-domains-hint"
            value={draft}
            maxLength={2000}
            disabled={saving || locked}
            placeholder="example.com, example.org"
            onChange={(event) => setDraft(event.target.value)}
          />
          <p id="company-domains-hint" className="m-0 text-caption text-muted-foreground">
            Separate several with a comma. Subdomains are listed on their own. Empty allows any email address.
          </p>
        </div>
      </SettingsBlock>
      {!locked && (
        <SettingsFooter>
          <Button type="submit" disabled={saving || !changed}>Save company domains</Button>
        </SettingsFooter>
      )}
    </form>
  )
}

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
      aria-label="Privacy contact"
      onSubmit={(event) => {
        event.preventDefault()
        if (changed)
          void onSave({ privacyContactName: draftName.trim(), privacyContactEmail: draftEmail.trim() })
      }}
    >
      <SettingsBlock>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1.5 text-label font-medium">
            Name
            <Input aria-label="Privacy contact name" value={draftName} maxLength={100} disabled={saving} onChange={(event) => setDraftName(event.target.value)} />
          </label>
          <label className="grid gap-1.5 text-label font-medium">
            Email
            <Input
              aria-label="Privacy contact email"
              type="email"
              value={draftEmail}
              maxLength={254}
              disabled={saving}
              onChange={(event) => setDraftEmail(event.target.value)}
            />
          </label>
        </div>
      </SettingsBlock>
      <SettingsFooter>
        <Button type="submit" disabled={saving || !changed}>
          Save privacy contact
        </Button>
      </SettingsFooter>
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
      aria-label="Backup time"
      onSubmit={(event) => {
        event.preventDefault()
        if (value !== null && value !== minute) void onSave(value)
      }}
    >
        <NumberSetting
          label="Start the backup at"
          hint={`Pick a quiet hour. ${timezone} time.`}
          type="time"
          inputClassName="w-[140px]"
          value={draft}
          required
          disabled={saving || locked}
          onChange={(event) => setDraft(event.target.value)}
        />
      {!locked && (
        <SettingsFooter>
          <Button type="submit" disabled={saving || value === null || value === minute}>
            Save backup time
          </Button>
        </SettingsFooter>
      )}
    </form>
  )
}

function NumberSettings({
  id,
  title,
  description,
  saveLabel = `Save ${title.toLowerCase()}`,
  fields,
  values,
  saving,
  locked = false,
  onSave,
}: {
  id: string
  title: string
  description?: string
  saveLabel?: string
  fields: NumberField[]
  values: SystemSettings
  saving: boolean
  locked?: boolean
  onSave: (changes: Partial<SystemSettings>) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, String(values[f.key])])),
  )
  const problemOf = (f: NumberField) => rangeProblem(f, draft) ?? warningProblem(f, draft)
  const invalid = fields.filter((f) => problemOf(f))
  const changed = fields.filter((f) => Number(draft[f.key]) !== values[f.key])
  return (
    <SettingsSection id={id} title={title} description={description} locked={locked}>
      <form
        aria-label={title}
        onSubmit={(event) => {
          event.preventDefault()
          if (invalid.length || !changed.length) return
          void onSave(Object.fromEntries(changed.map((f) => [f.key, Number(draft[f.key])])))
        }}
      >
        <div>
          {fields.map((f) => (
            <NumberSetting
              key={f.key}
              label={f.label}
              unit={f.unit}
              hint={`${f.help} ${rangeOf(f)}.`.trim()}
              type="number"
              inputMode="numeric"
              min={f.zeroTurnsOff ? 0 : f.min}
              max={f.max}
              step={1}
              value={draft[f.key]}
              aria-invalid={invalid.includes(f)}
              error={problemOf(f)}
              disabled={saving || locked}
              onChange={(event) => setDraft({ ...draft, [f.key]: event.target.value })}
            />
          ))}
        </div>
        {!locked && (
          <SettingsFooter>
            <Button type="submit" disabled={saving || !!invalid.length || !changed.length}>
              {saveLabel}
            </Button>
          </SettingsFooter>
        )}
      </form>
    </SettingsSection>
  )
}
