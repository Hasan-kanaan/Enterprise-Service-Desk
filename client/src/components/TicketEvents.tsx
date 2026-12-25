import { useCallback, useState } from 'react'
import api from '@/services/api'
import { useOlderPages, uniqueById } from '@/hooks/useOlderPages'
import { useResource } from '@/hooks/useResource'
import { eventText } from '@/lib/ticket-events'
import type { TicketEventPage } from '@/types/tickets'
import { formatDate } from '@/types/ticketPresentation'
import { Button } from '@/components/ui/button'
import { Disclosure } from './patterns/DetailCard'
import { ErrorState } from './TicketUI'

const merge = (current: TicketEventPage, older: TicketEventPage) => ({ ...older, items: uniqueById([...current.items, ...older.items]) })

export function TicketEvents({ ticketId, refreshKey, liveKey }: { ticketId: number; refreshKey: number; liveKey: number }) {
  const [opened, setOpened] = useState(false)
  return (
    <Disclosure title="History" titleId="ticket-events" className="ticket-events" onOpen={() => setOpened(true)}>
      {opened && <EventList ticketId={ticketId} refreshKey={refreshKey} liveKey={liveKey} />}
    </Disclosure>
  )
}

function EventList({ ticketId, refreshKey, liveKey }: { ticketId: number; refreshKey: number; liveKey: number }) {
  const path = `/tickets/${ticketId}/events`
  const resource = useResource(
    useCallback(async (signal: AbortSignal) => (await api.get<TicketEventPage>(path, { signal })).data, [path]),
    refreshKey,
    liveKey,
  )
  const pages = useOlderPages(resource.data, merge, (fresh, open) => ({ ...open, items: uniqueById([...fresh.items, ...open.items]) }))
  const data = pages.data
  if (!data)
    return resource.error ? (
      <ErrorState error={resource.error} onRetry={resource.reload} message="We could not load the history." />
    ) : (
      <p role="status" className="m-0 text-small text-muted-foreground">Loading…</p>
    )
  const loadOlder = () =>
    pages.load(async () => (await api.get<TicketEventPage>(path, { params: { cursor: data.nextCursor } })).data)
  return (
    <>
      {data.items.length ? (
        <ol className="m-0 grid list-none divide-y divide-border p-0">
          {data.items.map((event) => (
            <li key={event.id} className="grid min-w-0 gap-0.5 py-2.5 text-small last:pb-0 [overflow-wrap:anywhere] sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-6">
              <span>{eventText(event)}</span>
              <span className="text-caption text-muted-foreground max-sm:order-last">{formatDate(event.createdAt, true)}</span>
              {event.reason && <p className="m-0 whitespace-pre-wrap text-muted-foreground sm:col-span-2">“{event.reason}”</p>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="m-0 text-small text-muted-foreground">Nothing recorded yet.</p>
      )}
      {data.hasMore && (
        <Button variant="secondary" size="sm" className="justify-self-start max-sm:min-h-11" disabled={pages.loading} onClick={() => void loadOlder()}>
          {pages.loading ? 'Loading older history...' : 'Load more'}
        </Button>
      )}
      {!!pages.error && <ErrorState error={pages.error} onRetry={() => void loadOlder()} />}
    </>
  )
}
