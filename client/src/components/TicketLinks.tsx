import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { Link2, X } from 'lucide-react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import {
  createTicketLink,
  getTicketLinks,
  removeTicketLink,
  type LinkKind,
  type TicketLink,
} from '@/services/ticketLinks.service'
import { statusLabels } from '@/types/ticketPresentation'

const kindLabels: Record<TicketLink['kind'], string> = {
  RELATED: 'Related to',
  DUPLICATE_OF: 'Duplicate of',
  DUPLICATED_BY: 'Duplicated by',
  CAUSED_BY: 'Affected by incident',
  CAUSES: 'Affects',
}
const choices: { kind: LinkKind; label: string; hint: string }[] = [
  { kind: 'RELATED', label: 'Related to', hint: 'Just a reference between the two tickets.' },
  {
    kind: 'DUPLICATE_OF',
    label: 'This is a duplicate of',
    hint: "Closes this ticket. Its requester is told and follows the other ticket instead.",
  },
  {
    kind: 'CAUSED_BY',
    label: 'Affected by incident',
    hint: 'The other ticket is the main incident; resolving it can resolve this one.',
  },
  {
    kind: 'CAUSES',
    label: 'Incident affecting',
    hint: 'This ticket is the main incident; resolving it can resolve the other one.',
  },
]

/** Linked tickets: related, duplicates and major incidents. Support only. */
export function TicketLinksPanel({
  ticketId,
  liveKey,
  onChanged,
}: {
  ticketId: number
  liveKey?: number
  onChanged: () => void
}) {
  const resource = useResource(
    useCallback((signal: AbortSignal) => getTicketLinks(ticketId, signal), [ticketId]),
    0,
    liveKey,
  )
  const [adding, setAdding] = useState(false)
  const [kind, setKind] = useState<LinkKind>('RELATED')
  const [other, setOther] = useState('')
  const [busy, setBusy] = useState(false)
  const data = resource.data
  if (!data) return null
  if (!data.links.length && !data.canLink) return null
  const number = Number(other.replace(/^#/, '').trim())
  const valid = Number.isInteger(number) && number > 0 && number !== ticketId
  const add = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid || busy) return
    if (
      kind === 'DUPLICATE_OF' &&
      !window.confirm(`Close this ticket as a duplicate of #${number}? Its requester will follow #${number} instead.`)
    )
      return
    setBusy(true)
    try {
      await createTicketLink(ticketId, kind, number)
      toast.success(kind === 'DUPLICATE_OF' ? 'Closed as a duplicate' : 'Tickets linked')
      setOther('')
      setAdding(false)
      resource.reload()
      onChanged()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not link the tickets.'))
    } finally {
      setBusy(false)
    }
  }
  const remove = async (link: TicketLink) => {
    const note = link.kind === 'DUPLICATE_OF' ? ' This ticket stays closed.' : ''
    if (!window.confirm(`Remove the link to #${link.ticket.id}?${note}`)) return
    setBusy(true)
    try {
      await removeTicketLink(ticketId, link.id)
      resource.reload()
      onChanged()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not remove the link.'))
    } finally {
      setBusy(false)
    }
  }
  const incident = data.incident
  return (
    <section className="panel detail-body ticket-links" aria-label="Linked tickets">
      <div className="list-heading">
        <h2>Linked tickets</h2>
        {data.canLink && !adding && (
          <button className="text-button" onClick={() => setAdding(true)}>
            <Link2 size={15} aria-hidden="true" /> Link a ticket
          </button>
        )}
      </div>
      {incident && incident.affected > 0 && (
        <p className="incident-banner" role="status">
          <strong>Major incident</strong> affecting {incident.affected} ticket{incident.affected === 1 ? '' : 's'}
          {incident.resolvable > 0 && ` (${incident.resolvable} still open)`}. When you resolve it, you can resolve
          them with the same summary.
        </p>
      )}
      {data.links.length > 0 ? (
        <ul className="link-list">
          {data.links.map((link) => (
            <li key={link.id}>
              <span className="link-kind">{kindLabels[link.kind]}</span>{' '}
              {link.ticket.title !== undefined ? (
                <Link to={`/work/tickets/${link.ticket.id}`}>
                  #{link.ticket.id} {link.ticket.title}
                </Link>
              ) : (
                <span title="Not in your support work">#{link.ticket.id}</span>
              )}
              {link.ticket.status && <span className="muted small"> · {statusLabels[link.ticket.status]}</span>}
              {link.canRemove && (
                <button
                  className="icon-button"
                  aria-label={`Remove link to #${link.ticket.id}`}
                  disabled={busy}
                  onClick={() => void remove(link)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        !adding && <p className="muted small">No linked tickets.</p>
      )}
      {adding && (
        <form className="link-form" onSubmit={add}>
          <label className="field">
            <span>Link type</span>
            <select aria-label="Link type" value={kind} onChange={(event) => setKind(event.target.value as LinkKind)}>
              {choices.map((choice) => (
                <option key={choice.kind} value={choice.kind}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
          <p className="muted small">{choices.find((choice) => choice.kind === kind)?.hint}</p>
          <label className="field">
            <span>Ticket number</span>
            <input
              aria-label="Linked ticket number"
              inputMode="numeric"
              placeholder="e.g. 1042"
              value={other}
              onChange={(event) => setOther(event.target.value)}
            />
          </label>
          <div className="button-row">
            <button className="button primary" disabled={!valid || busy}>
              {kind === 'DUPLICATE_OF' ? 'Close as duplicate' : 'Link'}
            </button>
            <button type="button" className="text-button" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

/** For the requester: where a ticket closed as a duplicate went. */
export function DuplicateNotice({ ticketId, liveKey }: { ticketId: number; liveKey?: number }) {
  const resource = useResource(
    useCallback((signal: AbortSignal) => getTicketLinks(ticketId, signal), [ticketId]),
    0,
    liveKey,
  )
  const main = resource.data?.links.find((link) => link.kind === 'DUPLICATE_OF')?.ticket
  return (
    <div className="notice" role="status">
      This request was closed because the same issue is already being handled in{' '}
      {main ? (
        main.title !== undefined ? (
          <Link to={`/tickets/${main.id}`}>
            #{main.id} {main.title}
          </Link>
        ) : (
          <>ticket #{main.id}</>
        )
      ) : (
        'another ticket'
      )}
      . You follow that ticket now, so you'll get its updates. If this is a different problem, you can reopen your
      request with a reason.
    </div>
  )
}
