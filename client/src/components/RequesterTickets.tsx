import { useCallback } from 'react'
import { Link } from 'react-router-dom'
import api from '@/services/api'
import { useResource } from '@/hooks/useResource'
import { formatDate } from '@/types/ticketPresentation'
import { StatusBadge } from '@/components/TicketUI'
import type { TicketSummary } from '@/types/tickets'
import type { WorkOrigin } from '@/types/workNavigation'

const SHOWN = 5

/** The requester's other tickets, newest first, from the all-tickets list. */
export function RequesterTickets({
  ticketId,
  requesterId,
  basePath,
  origin,
  allPath,
}: {
  ticketId: number
  requesterId: number
  basePath: string
  origin: WorkOrigin
  allPath: string
}) {
  const resource = useResource(
    useCallback(
      async (signal: AbortSignal) =>
        (
          await api.get<{ items: TicketSummary[]; hasMore: boolean }>('/tickets', {
            signal,
            params: { queue: 'all', requesterId, sort: 'newest', limit: SHOWN + 1 },
          })
        ).data,
      [requesterId],
    ),
  )
  const others = (resource.data?.items ?? []).filter((item) => item.id !== ticketId)
  const more = others.length > SHOWN || !!resource.data?.hasMore
  return (
    <section className="panel detail-body">
      <h2>Previous tickets of this requester</h2>
      {resource.loading && !resource.data ? (
        <p className="muted">Loading…</p>
      ) : resource.error ? (
        <p className="muted">Could not load their other tickets.</p>
      ) : others.length ? (
        <>
          <ul className="requester-tickets">
            {others.slice(0, SHOWN).map((item) => (
              <li key={item.id}>
                <Link to={`${basePath}/${item.id}`} state={{ workOrigin: origin }}>
                  #{item.id} {item.title}
                </Link>
                <span className="muted">
                  <StatusBadge status={item.status} /> {formatDate(item.createdAt)}
                </span>
              </li>
            ))}
          </ul>
          {more && (
            <Link className="text-button" to={`${allPath}?requester=${requesterId}`}>
              See all their tickets
            </Link>
          )}
        </>
      ) : (
        <p className="muted">No other tickets.</p>
      )}
    </section>
  )
}
