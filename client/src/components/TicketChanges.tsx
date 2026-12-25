import { ChevronRight } from 'lucide-react'
import api from '@/services/api'
import { Disclosure } from './patterns/DetailCard'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/TicketUI'
import { uniqueById, useOlderPages } from '@/hooks/useOlderPages'
import { formatDate } from '@/types/ticketPresentation'
import type { TicketChange, TicketChangePage } from '@/types/tickets'

const names: Record<Exclude<TicketChange['field'], 'ANSWER'>, string> = {
  TITLE: 'the title',
  DESCRIPTION: 'the description',
  CATEGORY: 'the category',
  REGIONS: 'the affected regions',
  DEPARTMENTS: 'the affected departments',
  TAGS: 'the tags',
}
const merge = (current: TicketChangePage, older: TicketChangePage) => ({
  ...older,
  items: uniqueById([...current.items, ...older.items]),
})

function Version({ label, text }: { label: string; text: string | null }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="m-0 max-h-60 overflow-auto rounded-md bg-surface-2 px-3 py-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
        {text ?? <span className="text-subtle-foreground">Empty</span>}
      </dd>
    </div>
  )
}

export function TicketChanges({ ticketId, changes }: { ticketId: number; changes: TicketChangePage }) {
  const pages = useOlderPages(changes, merge, (fresh, open) => ({
    ...open,
    items: uniqueById([...fresh.items, ...open.items]),
  }))
  const data = pages.data ?? changes
  if (!data.items.length) return null
  const loadOlder = () =>
    pages.load(
      async () =>
        (
          await api.get<TicketChangePage>(`/tickets/${ticketId}/changes`, {
            params: { cursor: data.nextCursor },
          })
        ).data,
    )
  return (
    <Disclosure title="Edit history" titleId="ticket-changes-heading" count={data.hasMore ? undefined : data.items.length} className="ticket-changes">
      <ol className="m-0 grid list-none gap-1 p-0">
        {data.items.map((change) => (
          <li key={change.id} className="min-w-0">
            <details className="group/change">
              <summary className="flex min-h-10 cursor-pointer list-none items-start gap-2 rounded-md py-2 text-small outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-placeholder transition-transform group-open/change:rotate-90" aria-hidden="true" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <strong className="font-medium">{change.changedBy?.displayName ?? 'Former user'}</strong> changed{' '}
                  {change.field === 'ANSWER' ? `the answer to “${change.question}”` : names[change.field]}
                  <span className="text-muted-foreground"> · {formatDate(change.createdAt, true)}</span>
                </span>
              </summary>
              <dl className="mt-1 mb-3 grid min-w-0 gap-3 pl-5.5 text-small sm:grid-cols-2">
                <Version label="Before" text={change.before} />
                <Version label="After" text={change.after} />
              </dl>
            </details>
          </li>
        ))}
      </ol>
      {data.hasMore && (
        <Button variant="secondary" size="sm" className="justify-self-start" disabled={pages.loading} onClick={() => void loadOlder()}>
          {pages.loading ? 'Loading older edits...' : 'Load older edits'}
        </Button>
      )}
      {!!pages.error && <ErrorState error={pages.error} onRetry={() => void loadOlder()} />}
    </Disclosure>
  )
}
