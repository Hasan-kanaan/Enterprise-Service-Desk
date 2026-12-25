import { useState, type FormEvent, type ReactNode } from 'react'
import { ChevronDown, LoaderCircle } from 'lucide-react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import { applyBulk, getBulkTeams, type BulkAction, type BulkOutcome } from '@/services/bulk.service'
import { statusLabels } from '@/types/ticketPresentation'
import { ticketPriorities, type TicketPriority, type TicketStatus, type TicketSummary } from '@/types/tickets'
import { AssigneePicker } from './AssigneePicker'
import { ErrorState } from './TicketUI'
import type { FoundPerson } from './patterns/PersonSearch'
import { ReasonField } from './patterns/ReasonField'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const bulkStatuses: TicketStatus[] = ['IN_PROGRESS', 'WAITING_FOR_EMPLOYEE', 'BLOCKED', 'RESOLVED', 'CLOSED']
const priorityLabel = (priority: string) => priority.charAt(0) + priority.slice(1).toLowerCase()
const MOST = 50
type Mode = 'status' | 'priority' | 'reassign'

export function BulkActionBar({
  selected,
  manager,
  canChangeStatus = true,
  onClear,
  onApplied,
}: {
  selected: TicketSummary[]
  manager: boolean
  canChangeStatus?: boolean
  onClear: () => void
  onApplied: (outcome: BulkOutcome) => void
}) {
  const [mode, setMode] = useState<Mode | null>(null)
  const [status, setStatus] = useState<TicketStatus>('IN_PROGRESS')
  const [summary, setSummary] = useState('')
  const [question, setQuestion] = useState('')
  const [priority, setPriority] = useState<TicketPriority>('HIGH')
  const [teamId, setTeamId] = useState<number | null>(null)
  const [agent, setAgent] = useState<FoundPerson | null>(null)
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
  const teams = useResource(getBulkTeams)
  const teamChoices = teams.data?.teams ?? []
  const team = teamId ?? (teamChoices.length === 1 ? teamChoices[0].id : null)
  const count = selected.length
  const moves = team !== null && selected.some((ticket) => ticket.assignedTeamId !== null && ticket.assignedTeamId !== team)
  const tooMany = count > MOST
  const needsExplanation = status === 'WAITING_FOR_EMPLOYEE' || status === 'BLOCKED'
  const apply = async (action: BulkAction) => {
    setBusy(true)
    try {
      const result = await applyBulk(selected, action)
      if (result.succeeded) toast.success(`Updated ${result.succeeded} ticket${result.succeeded === 1 ? '' : 's'}`)
      setMode(null)
      setSummary('')
      setQuestion('')
      setAgent(null)
      setReason('')
      onApplied(result)
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not update the tickets.'))
    } finally {
      setBusy(false)
    }
  }
  const form = (kind: Mode, label: string, ready: boolean, action: () => BulkAction, children: ReactNode) => (
    <Popover open={mode === kind} onOpenChange={(open) => !busy && setMode(open ? kind : null)}>
      <PopoverTrigger asChild>
        <Button type="button" variant="secondary" size="sm" disabled={busy || tooMany}>
          {label}
          <ChevronDown aria-hidden="true" className="text-placeholder" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(340px,calc(100vw-32px))] p-4" aria-label={label}>
        <form
          className="grid gap-3 [&_.field]:mt-0"
          onSubmit={(event: FormEvent) => {
            event.preventDefault()
            if (ready && !busy) void apply(action())
          }}
        >
          <fieldset disabled={busy} className="m-0 grid min-w-0 gap-3 border-0 p-0">{children}</fieldset>
          <Button className="justify-self-end" disabled={!ready || busy}>
            {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            {busy ? 'Saving…' : `Apply to ${count}`}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
  return (
    <section className="bulk-bar flex min-h-[70px] flex-wrap items-center gap-2.5 border-b border-border bg-primary-soft px-6 py-4 max-sm:px-4" aria-label="Bulk actions">
      <strong className="mr-1 text-label" aria-live="polite">{count} selected</strong>
      {canChangeStatus && form(
        'status',
        'Change status',
        (status !== 'RESOLVED' || !!summary.trim()) && (!needsExplanation || !!question.trim()),
        () => ({
          action: 'status',
          status,
          ...(status === 'RESOLVED' ? { resolutionSummary: summary.trim() } : {}),
          ...(needsExplanation ? { message: question.trim() } : {}),
        }),
        <>
          <NativeSelect aria-label="New status" value={status} onChange={(event) => setStatus(event.target.value as TicketStatus)}>
            {bulkStatuses.filter((item) => manager || item !== 'CLOSED').map((item) => <option key={item} value={item}>{statusLabels[item]}</option>)}
          </NativeSelect>
          {status === 'RESOLVED' && (
            <ReasonField label="What fixed it" ariaLabel="Bulk resolution summary" hint="Added to every ticket." rows={3} maxLength={4000} value={summary} onChange={setSummary} />
          )}
          {needsExplanation && (
            <ReasonField
              key={status}
              label={status === 'BLOCKED' ? 'Why are they blocked?' : 'What do you need from the employees?'}
              ariaLabel="Bulk message to the employees"
              hint="Sent on every ticket."
              rows={3}
              maxLength={4000}
              value={question}
              onChange={setQuestion}
            />
          )}
        </>,
      )}
      {manager &&
        form(
          'priority',
          'Change priority',
          true,
          () => ({ action: 'priority', priority }),
          <NativeSelect aria-label="New priority" value={priority} onChange={(event) => setPriority(event.target.value as TicketPriority)}>
            {ticketPriorities.map((item) => <option key={item} value={item}>{priorityLabel(item)}</option>)}
          </NativeSelect>,
        )}
      {form(
        'reassign',
        'Assign',
        team !== null && (!moves || !!reason.trim()),
        () => ({
          action: 'reassign',
          teamId: team!,
          agentId: agent?.id ?? null,
          ...(moves ? { reason: reason.trim() } : {}),
        }),
        teams.error ? (
          <ErrorState error={teams.error} onRetry={teams.reload} message="We could not load the teams." />
        ) : teams.data && !teamChoices.length ? (
          <p className="m-0 text-small text-muted-foreground">There are no teams yet.</p>
        ) : (
          <>
            {teamChoices.length > 1 && (
              <label className="field">
                Team
                <NativeSelect
                  aria-label="Team"
                  value={team ?? ''}
                  onChange={(event) => {
                    setTeamId(Number(event.target.value) || null)
                    setAgent(null)
                  }}
                >
                  <option value="">Choose a team</option>
                  {teamChoices.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </NativeSelect>
              </label>
            )}
            <AssigneePicker
              label="Agent"
              optional
              value={agent}
              onChange={setAgent}
              disabledText="Choose a team first."
              url={team === null ? null : `/tickets/bulk/people?teamId=${team}`}
            />
            {moves && (
              <ReasonField label="Why does the team change?" ariaLabel="Why the team changes" hint="Support staff can read this." rows={2} maxLength={2000} value={reason} onChange={setReason} />
            )}
          </>
        ),
      )}
      <Button variant="ghost" size="sm" disabled={busy} onClick={onClear}>Clear selection</Button>
      {tooMany && <span className="text-small text-warning">Select at most {MOST} tickets at a time.</span>}
    </section>
  )
}
