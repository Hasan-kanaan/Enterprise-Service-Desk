import { useState } from 'react'
import { toast } from 'sonner'
import { getApiErrorMessage } from '@/services/api'
import { updateTicket } from '@/services/tickets.service'
import {
  ticketPriorities,
  type SlaState,
  type TicketDetail,
  type TicketPriority,
} from '@/types/tickets'
import { formatDate } from '@/types/ticketPresentation'
import { PriorityLabel } from './SlaBadge'

const stateText: Record<SlaState, string> = {
  ON_TRACK: 'On track',
  DUE_SOON: 'Due soon',
  OVERDUE: 'Overdue',
  PAUSED: 'Paused while waiting on the requester',
  MET: 'Met',
  MISSED: 'Missed',
}

/** Priority, its control for the manager or team lead, and both due times. */
export function TicketSlaPanel({
  ticket,
  canSetPriority,
  onChanged,
}: {
  ticket: TicketDetail
  canSetPriority: boolean
  onChanged: () => void
}) {
  const [priority, setPriority] = useState<TicketPriority>(ticket.priority)
  const [busy, setBusy] = useState(false)
  const sla = ticket.sla
  const save = async () => {
    setBusy(true)
    try {
      await updateTicket(ticket.id, {
        priority,
        expectedUpdatedAt: ticket.updatedAt,
      })
      toast.success('Priority updated. Due times were recalculated.')
      onChanged()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not change the priority.'))
      setPriority(ticket.priority)
    } finally {
      setBusy(false)
    }
  }
  const row = (label: string, due: string | null, state: SlaState | null, done?: string | null) => (
    <div>
      <dt>{label}</dt>
      <dd>
        {due ? (
          <>
            {done ? `Done ${formatDate(done, true)}` : `Due ${formatDate(due, true)}`}
            {state && (
              <span className={`sla-text sla-${state.toLowerCase().replace('_', '-')}`}>
                {' '}
                · {stateText[state]}
              </span>
            )}
          </>
        ) : (
          'No target'
        )}
      </dd>
    </div>
  )
  return (
    <section className="panel detail-body ticket-sla-panel">
      <h2>Priority &amp; due times</h2>
      {canSetPriority ? (
        <div className="priority-control">
          <label className="field" htmlFor="ticket-priority-control">
            Priority
            <select
              id="ticket-priority-control"
              value={priority}
              disabled={busy}
              onChange={(event) => setPriority(event.target.value as TicketPriority)}
            >
              {ticketPriorities.map((value) => (
                <option key={value} value={value}>
                  {value[0] + value.slice(1).toLowerCase()}
                </option>
              ))}
            </select>
          </label>
          {priority !== ticket.priority && (
            <button className="button primary" type="button" disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save priority'}
            </button>
          )}
        </div>
      ) : (
        <p>
          <PriorityLabel priority={ticket.priority} />{' '}
          <span className="small muted">Set by the responsible manager or team lead.</span>
        </p>
      )}
      {sla && (
        <dl className="metadata-grid">
          {row('First response', sla.firstResponse.dueAt, sla.firstResponse.state, sla.firstResponse.respondedAt)}
          {row('Resolution', sla.resolution.dueAt, sla.resolution.state, ticket.resolvedAt && sla.resolution.state !== null && ['MET', 'MISSED'].includes(sla.resolution.state) ? ticket.resolvedAt : null)}
        </dl>
      )}
      {!!ticket.priorityChanges?.length && (
        <details className="optional-fields">
          <summary>Priority history ({ticket.priorityChanges.length})</summary>
          <ul className="priority-history">
            {ticket.priorityChanges.map((change) => (
              <li key={change.id}>
                <PriorityLabel priority={change.fromPriority} /> →{' '}
                <PriorityLabel priority={change.toPriority} />{' '}
                <span className="small muted">
                  {change.changedBy?.displayName ?? 'Former user'},{' '}
                  {formatDate(change.createdAt, true)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
