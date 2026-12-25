import { useCallback, useState, type ReactNode, useRef } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { ArrowUpRight, FileArchive, ShieldCheck } from 'lucide-react'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { PersonField } from '@/components/PersonFilter'
import { ExportTable, MyExports } from '@/components/DataExports'
import { AdminDialog } from '@/components/AdminDialog'
import { Notice } from '@/components/patterns/Notice'
import { ReasonField } from '@/components/patterns/ReasonField'
import { EmptyState } from '@/components/patterns/EmptyState'
import { FilterTabs } from '@/components/patterns/FilterTabs'
import { PageHeader } from '@/components/patterns/PageHeader'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { getApiErrorMessage } from '@/services/api'
import {
  getAllExports,
  getLegalHolds,
  placeLegalHold,
  releaseLegalHold,
  requestExport,
  type LegalHold,
} from '@/services/privacy.service'

const when = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

type Tab = 'holds' | 'exports' | 'access'
const tabs = [
  ['holds', 'Legal holds'],
  ['exports', 'Exports'],
  ['access', 'Access requests'],
] as const

export function DataProtectionPage() {
  const [version, setVersion] = useState(0)
  const [tab, setTab] = useState<Tab>('holds')
  const reload = () => setVersion((value) => value + 1)
  return (
    <div className="settings-page grid gap-6">
      <PageHeader
        title="Data protection"
        description={
          <>
            Legal holds, exports and access requests.{' '}
            <span className="inline-flex flex-wrap gap-x-4">
              <HeaderLink to="/admin/settings#data-retention">Retention periods</HeaderLink>
              <HeaderLink to="/admin/accounts">Erase a person</HeaderLink>
              <HeaderLink to="/privacy">Privacy notice</HeaderLink>
            </span>
          </>
        }
      />
      <FilterTabs label="Data protection sections" value={tab} options={tabs} onChange={setTab} className="px-0 max-sm:px-0" />
      {tab === 'holds' && <LegalHolds version={version} onChange={reload} />}
      {tab === 'exports' && <ExportsLog version={version} />}
      {tab === 'access' && <PersonExport onDone={reload} />}
    </div>
  )
}

function HeaderLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="inline-flex items-center gap-0.5 font-medium text-primary no-underline hover:underline">
      {children}
      <ArrowUpRight className="size-3.5" aria-hidden="true" />
    </Link>
  )
}

function FormCard({
  title,
  titleId,
  description,
  footer,
  children,
  ...form
}: {
  title: string
  titleId: string
  description: string
  footer: ReactNode
  children: ReactNode
} & Omit<React.ComponentProps<'form'>, 'title'>) {
  return (
    <Card className="overflow-hidden">
      <form {...form}>
        <div className="grid gap-0.5 border-b border-border px-6 max-sm:px-4 py-4">
          <h2 id={titleId} className="m-0 text-h2">{title}</h2>
          <p className="m-0 text-caption text-muted-foreground">{description}</p>
        </div>
        <div className="grid gap-5 px-6 max-sm:px-4 py-5 [&_.field]:mt-0">{children}</div>
        <div className="flex justify-end gap-2 border-t border-border bg-surface-2 px-6 max-sm:px-4 py-3">{footer}</div>
      </form>
    </Card>
  )
}

function LegalHolds({ version, onChange }: { version: number; onChange: () => void }) {
  const [showReleased, setShowReleased] = useState(false)
  const load = useCallback((signal: AbortSignal) => getLegalHolds(showReleased, signal), [showReleased])
  const holds = useResource(load, version)
  const [appliesTo, setAppliesTo] = useState<'ticket' | 'person'>('ticket')
  const [ticket, setTicket] = useState('')
  const [holdError, setHoldError] = useState('')
  const [person, setPerson] = useState<number>()
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [releasing, setReleasing] = useState<LegalHold | null>(null)
  const ticketId = Number(ticket.replace(/^#/, ''))
  const target =
    appliesTo === 'ticket'
      ? ticket && Number.isInteger(ticketId) && ticketId > 0 ? { ticketId } : null
      : person ? { userId: person } : null
  const valid = !!target && reason.trim().length >= 10
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[400px_minmax(0,1fr)]">
      <FormCard
        title="Place a legal hold"
        titleId="legal-holds"
        description="Keeps data out of retention and erasure until released."
        aria-label="Place a legal hold"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!valid || !target) return
          setSaving(true)
          setHoldError('')
          try {
            await placeLegalHold({ ...target, reason: reason.trim() })
            toast.success('Legal hold placed')
            setTicket('')
            setPerson(undefined)
            setReason('')
            onChange()
          } catch (error) {
            setHoldError(getApiErrorMessage(error, 'Could not place the hold'))
          } finally {
            setSaving(false)
          }
        }}
        footer={
          <Button type="submit" disabled={saving || !valid}>
            Place hold
          </Button>
        }
      >
        <div className="grid gap-1.5">
          <span id="hold-applies-to" className="text-label font-medium">Applies to</span>
          <div role="radiogroup" aria-labelledby="hold-applies-to" className="inline-flex w-fit rounded-md bg-surface-3 p-0.5">
            {(['ticket', 'person'] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={appliesTo === option}
                disabled={saving}
                onClick={() => setAppliesTo(option)}
                className={cn(
                  'min-h-9 min-w-24 cursor-pointer rounded-[6px] border-0 bg-transparent px-4 text-label text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  appliesTo === option && 'bg-card font-medium text-foreground shadow-sm',
                )}
              >
                {option === 'ticket' ? 'Ticket' : 'Person'}
              </button>
            ))}
          </div>
        </div>
        {appliesTo === 'ticket' ? (
          <label className="grid gap-1.5 text-label font-medium">
            Ticket number
            <Input
              className="w-[160px]"
              inputMode="numeric"
              value={ticket}
              placeholder="e.g. 1234"
              disabled={saving}
              onChange={(event) => {
                setTicket(event.target.value.trim())
                setHoldError('')
              }}
              aria-invalid={!!holdError || undefined}
            />
          </label>
        ) : (
          <PersonField kind="requester" label="Person" value={person} onChange={setPerson} />
        )}
        <ReasonField value={reason} onChange={setReason} disabled={saving} minLength={10} rows={3} hint="At least 10 characters, such as the case reference." />
        {holdError && (
          <p className="m-0 text-small text-danger" role="alert">
            {holdError}
          </p>
        )}
      </FormCard>

      <TableCard>
        <TableCardHeader
          title={showReleased ? 'All holds' : 'Active holds'}
          count={holds.data?.length}
          actions={
            <label className="inline-flex cursor-pointer items-center gap-2 text-label text-muted-foreground">
              <Switch checked={showReleased} onCheckedChange={setShowReleased} aria-label="Show released holds" />
              Show released
            </label>
          }
        />
        {holds.loading && !holds.data ? (
          <LoadingState label="Loading holds..." />
        ) : !holds.data ? (
          <ErrorState error={holds.error} onRetry={holds.reload} resourceName="legal holds" />
        ) : !holds.data.length ? (
          <EmptyState
            icon={ShieldCheck}
            title={showReleased ? 'No legal holds' : 'No active legal holds'}
            description="Holds you place will appear here."
          />
        ) : (
          <div className="relative max-w-full overflow-x-auto" role="region" aria-label="Legal holds" tabIndex={0}>
            <table className="phone-rows w-full sm:min-w-[640px] border-collapse text-small">
              <thead className="bg-surface-2">
                <tr>
                  <th scope="col" className="h-10 px-4 py-0 text-left align-middle text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase first:pl-6 last:pr-6">Subject</th>
                  <th scope="col" className="h-10 px-4 py-0 text-left align-middle text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase first:pl-6 last:pr-6">Reason</th>
                  <th scope="col" className="h-10 px-4 py-0 text-left align-middle text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase first:pl-6 last:pr-6">Placed by</th>
                  <th scope="col" className="h-10 px-4 py-0 text-left align-middle text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase first:pl-6 last:pr-6">Placed</th>
                  {showReleased && <th scope="col" className="h-10 px-4 py-0 text-left align-middle text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase first:pl-6 last:pr-6">Released</th>}
                  <th scope="col" className="h-10 px-4 py-0 text-left align-middle text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase first:pl-6 last:pr-6"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {holds.data.map((hold) => (
                  <tr key={hold.id} className={cn('border-b border-border last:border-b-0', hold.releasedAt && 'text-muted-foreground')}>
                    <td className="px-4 py-3 align-top first:pl-6 last:pr-6 whitespace-nowrap">
                      {hold.ticket ? (
                        <Link className="font-medium text-primary" to={`/admin/tickets/${hold.ticket.id}`}>Ticket #{hold.ticket.id}</Link>
                      ) : (
                        <span className="font-medium">{hold.user?.displayName ?? '—'}</span>
                      )}
                    </td>
                    <td data-cell="line" className="px-4 py-3 align-top first:pl-6 last:pr-6 [overflow-wrap:anywhere]">{hold.reason}</td>
                    <td data-cell="dot" data-label="Placed by" className="px-4 py-3 align-top first:pl-6 last:pr-6">{hold.placedBy.displayName}</td>
                    <td className="px-4 py-3 align-top first:pl-6 last:pr-6 whitespace-nowrap text-muted-foreground">{when(hold.placedAt)}</td>
                    {showReleased && (
                      <td data-cell="line" className="px-4 py-3 align-top first:pl-6 last:pr-6">
                        {hold.releasedAt ? (
                          <span className="grid gap-0.5">
                            <span className="whitespace-nowrap">{when(hold.releasedAt)}</span>
                            <span className="text-caption text-muted-foreground">
                              by {hold.releasedBy?.displayName}: {hold.releaseReason}
                            </span>
                          </span>
                        ) : (
                          <Badge tone="warning">Active</Badge>
                        )}
                      </td>
                    )}
                    <td data-cell="line" className="px-4 py-3 align-top first:pl-6 last:pr-6 text-right empty:hidden">
                      {!hold.releasedAt && (
                        <Button type="button" variant="secondary" size="sm" onClick={() => setReleasing(hold)}>
                          Release
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {releasing && (
          <ReleaseHold
            hold={releasing}
            onClose={() => setReleasing(null)}
            onDone={() => {
              setReleasing(null)
              onChange()
            }}
          />
        )}
      </TableCard>
    </div>
  )
}

function ReleaseHold({ hold, onClose, onDone }: { hold: LegalHold; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  return (
    <AdminDialog
      title="Release this hold?"
      description={`${hold.ticket ? `Ticket #${hold.ticket.id}` : hold.user?.displayName} · Placed by ${hold.placedBy.displayName} on ${when(hold.placedAt)}`}
      submitLabel="Release hold"
      busyLabel="Releasing…"
      onClose={onClose}
      onDone={() => {
        toast.success('Hold released. Retention applies again from the next daily run.')
        onDone()
      }}
      valid={reason.trim().length >= 10}
      missing="Give a reason of at least 10 characters."
      submit={() => releaseLegalHold(hold.id, reason.trim())}
    >
      <Notice tone="warning">Retention applies again from the next daily run.</Notice>
      <ReasonField value={reason} onChange={setReason} minLength={10} hint="At least 10 characters." />
    </AdminDialog>
  )
}

function PersonExport({ onDone }: { onDone: () => void }) {
  const [person, setPerson] = useState<number>()
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const sending = useRef(false)
  const [started, setStarted] = useState(0)
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[400px_minmax(0,1fr)]">
      <FormCard
        title="One person’s data"
        titleId="person-export"
        description="For a formal access request."
        aria-label="Export one person's data"
        onSubmit={async (event) => {
          event.preventDefault()
          if (sending.current || !person || reason.trim().length < 10) return
          sending.current = true
          setSaving(true)
          try {
            await requestExport({ kind: 'PERSON_DATA', subjectUserId: person, reason: reason.trim() })
            toast.success('Preparing the export. It appears below when it is ready.')
            setReason('')
            setStarted((value) => value + 1)
            onDone()
          } catch (error) {
            toast.error(getApiErrorMessage(error, 'Could not start the export'))
          } finally {
            sending.current = false
            setSaving(false)
          }
        }}
        footer={
          <Button type="submit" disabled={saving || !person || reason.trim().length < 10}>
            Export their data
          </Button>
        }
      >
        <Notice>The ZIP holds everything kept about them, internal notes included. Only you can download it, for 24 hours.</Notice>
        <PersonField kind="requester" label="Person" value={person} onChange={setPerson} />
        <ReasonField value={reason} onChange={setReason} disabled={saving} minLength={10} rows={3} hint="At least 10 characters, such as the request reference." />
      </FormCard>
      <MyExports
        kinds={['PERSON_DATA']}
        refreshKey={started}
        title="Your exports"
        empty={<EmptyState icon={FileArchive} titleAs="h3" title="No exports yet" description="Files you ask for here appear when they are ready." />}
      />
    </div>
  )
}

function ExportsLog({ version }: { version: number }) {
  const exports = useResource(getAllExports, version)
  return (
    <TableCard role="region" aria-labelledby="exports-log">
      <TableCardHeader
        title="Exports"
        titleId="exports-log"
        count={exports.data?.length}
        description="The latest 100, by anyone. Each one is also in the audit log."
      />
      {exports.loading && !exports.data ? (
        <LoadingState label="Loading exports..." />
      ) : !exports.data ? (
        <ErrorState error={exports.error} onRetry={exports.reload} resourceName="exports" />
      ) : !exports.data.length ? (
        <EmptyState icon={FileArchive} title="No exports yet" description="Exports anyone asks for will appear here." />
      ) : (
        <ExportTable items={exports.data} />
      )}
    </TableCard>
  )
}
