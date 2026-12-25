import type { NumberedPage } from '@/hooks/useNumberedList'
import { useCallback } from 'react'
import { Link } from 'react-router-dom'
import api from '@/services/api'
import { useResource } from '@/hooks/useResource'
import { formatDate } from '@/types/ticketPresentation'
import { StatusBadge } from '@/components/TicketUI'
import type { TicketSummary } from '@/types/tickets'
import type { WorkOrigin } from '@/types/workNavigation'
import { Disclosure } from './patterns/DetailCard'

const SHOWN = 5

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
          await api.get<NumberedPage<TicketSummary>>('/tickets', {
            signal,
            params: { queue: 'all', requesterId, sort: 'newest', pageSize: SHOWN + 1 },
          })
        ).data,
      [requesterId],
    ),
  )
  const others = (resource.data?.items ?? []).filter((item) => item.id !== ticketId)
  const total = Math.max(0, (resource.data?.total ?? 1) - 1)
  return (
    <Disclosure title="Their other tickets" label="Their other tickets" count={resource.data ? total : undefined} tight>
      {resource.loading && !resource.data ? (
        <p role="status" className="m-0 text-small text-muted-foreground">Loading…</p>
      ) : resource.error ? (
        <p className="m-0 text-small text-muted-foreground">Could not load their other tickets.</p>
      ) : others.length ? (
        <>
          <ul className="requester-tickets m-0 grid list-none gap-3 p-0">
            {others.slice(0, SHOWN).map((item) => (
              <li key={item.id} className="grid min-w-0 justify-items-start gap-1 text-small [overflow-wrap:anywhere]">
                <Link className="font-medium text-primary no-underline hover:underline" to={`${basePath}/${item.id}`} state={{ workOrigin: origin }}>
                  #{item.id} {item.title}
                </Link>
                <span className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
                  <StatusBadge status={item.status} /> {formatDate(item.createdAt)}
                  {item.mergedInto && ` · Merged into #${item.mergedInto.id}`}
                </span>
              </li>
            ))}
          </ul>
          {total > SHOWN && (
            <Link className="text-label text-primary no-underline hover:underline" to={`${allPath}?requester=${requesterId}`}>
              See all {total}
            </Link>
          )}
        </>
      ) : (
        <p className="m-0 text-small text-muted-foreground">No other tickets.</p>
      )}
    </Disclosure>
  )
}
