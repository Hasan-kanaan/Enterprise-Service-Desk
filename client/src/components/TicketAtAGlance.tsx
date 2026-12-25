import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { getApiErrorMessage } from '@/services/api'
import { updateTicket } from '@/services/tickets.service'
import { ticketPriorities, type SlaState, type TicketDetail, type TicketPriority } from '@/types/tickets'
import { formatDate, isTerminal } from '@/types/ticketPresentation'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { DetailCard, Fact, Facts } from './patterns/DetailCard'
import { PriorityBadge, StatusBadge } from './TicketUI'

const states: Record<SlaState, { text: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }> = {
  ON_TRACK: { text: 'On track', tone: 'success' },
  DUE_SOON: { text: 'Due soon', tone: 'warning' },
  OVERDUE: { text: 'Overdue', tone: 'danger' },
  PAUSED: { text: 'Paused, waiting on the requester', tone: 'neutral' },
  MET: { text: 'Met', tone: 'success' },
  MISSED: { text: 'Missed', tone: 'danger' },
}

const managerNames = (managers: { displayName: string }[]) =>
  managers.length ? `${managers.length === 1 ? 'Manager' : 'Managers'}: ${managers.map((manager) => manager.displayName).join(', ')}` : 'No manager'

function Target({ dueAt, doneAt, state }: { dueAt: string | null; doneAt?: string | null; state: SlaState | null }) {
  if (!dueAt) return 'No target'
  return (
    <span className="grid justify-items-start gap-1">
      {doneAt ? `Done ${formatDate(doneAt, true)}` : formatDate(dueAt, true)}
      {state && <Badge tone={states[state].tone} className="whitespace-normal">{states[state].text}</Badge>}
    </span>
  )
}

function PriorityFact({ ticket, canSet, onChanged }: { ticket: TicketDetail; canSet: boolean; onChanged: () => void }) {
  const [priority, setPriority] = useState<TicketPriority>(ticket.priority)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      await updateTicket(ticket.id, { priority, base: { priority: ticket.priority } })
      toast.success('Priority updated. Due times were recalculated.')
      onChanged()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not change the priority.'))
      setPriority(ticket.priority)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Fact label="Priority">
      <span className="grid justify-items-start gap-2">
        {canSet ? (
          <NativeSelect
            id="ticket-priority-control"
            aria-label="Priority"
            wrapperClassName="w-[132px]"
            value={priority}
            disabled={busy}
            onChange={(event) => setPriority(event.target.value as TicketPriority)}
          >
            {ticketPriorities.map((value) => (
              <option key={value} value={value}>{value[0] + value.slice(1).toLowerCase()}</option>
            ))}
          </NativeSelect>
        ) : (
          <PriorityBadge priority={ticket.priority} />
        )}
        {canSet && priority !== ticket.priority && (
          <Button type="button" size="sm" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save priority'}
          </Button>
        )}
        {!!ticket.priorityChanges?.length && (
          <details>
            <summary className="cursor-pointer text-caption text-primary">
              {ticket.priorityChanges.length === 1 ? 'Changed once' : `Changed ${ticket.priorityChanges.length} times`}
            </summary>
            <ul className="m-0 mt-2 grid list-none gap-2 p-0 text-caption">
              {ticket.priorityChanges.map((change) => (
                <li key={change.id} className="grid gap-1">
                  <span className="flex flex-wrap items-center gap-1">
                    <PriorityBadge priority={change.fromPriority} /> to <PriorityBadge priority={change.toPriority} />
                  </span>
                  <span className="text-muted-foreground">
                    {change.changedBy?.displayName ?? 'Former user'}, {formatDate(change.createdAt, true)}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </span>
    </Fact>
  )
}

export function TicketAtAGlance({
  ticket,
  category,
  regions,
  departments,
  tags,
  canSetPriority,
  ownerActions,
  onChanged,
}: {
  ticket: TicketDetail
  category: string
  regions: string
  departments: string
  tags: string
  canSetPriority: boolean
  ownerActions?: ReactNode
  onChanged: () => void
}) {
  const sla = ticket.sla
  const helping = ticket.ownership.helpingTeams
  const ended = sla?.resolution.state === 'MET' || sla?.resolution.state === 'MISSED'
  return (
    <DetailCard title="At a glance" titleId="ticket-glance" tight>
      <Facts>
        <Fact label="Status">
          <StatusBadge status={ticket.status} />
        </Fact>
        <PriorityFact key={ticket.priority} ticket={ticket} canSet={canSetPriority} onChanged={onChanged} />
        {sla && (
          <>
            <Fact label="First reply">
              <Target dueAt={sla.firstResponse.dueAt} doneAt={sla.firstResponse.respondedAt} state={sla.firstResponse.state} />
            </Fact>
            <Fact label="Resolve by">
              <Target dueAt={sla.resolution.dueAt} doneAt={ended ? ticket.resolvedAt : null} state={sla.resolution.state} />
            </Fact>
          </>
        )}
      </Facts>
      <div className="grid gap-3 border-t border-border pt-4">
        <div className="flex min-h-6 items-center justify-between gap-2">
          <h3 className="m-0 text-label">People</h3>
          {ownerActions}
        </div>
        <Facts>
          {helping.length ? (
            <Fact label="Teams">
              <ul className="m-0 grid list-none gap-2 p-0">
                {[...(ticket.ownership.team ? [{ ...ticket.ownership.team, managers: ticket.ownership.managers }] : []), ...helping].map((team) => (
                  <li key={team.id} className="grid">
                    {team.name}
                    <span className="text-caption text-muted-foreground">{managerNames(team.managers)}</span>
                  </li>
                ))}
              </ul>
            </Fact>
          ) : (
            <>
              <Fact label="Team">{ticket.ownership.team?.name}</Fact>
              <Fact label="Managers">{ticket.ownership.managers.map((manager) => manager.displayName).join(', ')}</Fact>
            </>
          )}
          <Fact label="Agent">
            {ticket.ownership.agent?.displayName ?? (isTerminal(ticket.status) ? null : 'Nobody yet')}
          </Fact>
        </Facts>
      </div>
      <Facts className="border-t border-border pt-4">
        <Fact label="Category">{category}</Fact>
        <Fact label="Regions">{regions}</Fact>
        <Fact label="Departments">{departments}</Fact>
        <Fact label="Tags">{tags}</Fact>
      </Facts>
    </DetailCard>
  )
}
