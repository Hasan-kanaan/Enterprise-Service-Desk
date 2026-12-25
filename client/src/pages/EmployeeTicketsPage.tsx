import { useCallback, useEffect, useEffectEvent } from 'react'
import api from '@/services/api'
import { OWN_REQUESTS_CHANGED } from '@/lib/own-requests'
import { SkeletonState } from '@/components/Skeleton'
import { RefreshSurface } from '@/components/RefreshSurface'
import { Plus, ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { useNumberedList, type NumberedPage } from '@/hooks/useNumberedList'
import { Pagination } from '@/components/patterns/Pagination'
import { useListFilters } from '@/hooks/useListFilters'
import {
  getRequesterSummary,
  getTicketOptions,
} from '@/services/tickets.service'
import {
  ticketStatuses,
  type TicketSummary,
  type TicketStatus,
} from '@/types/tickets'
import { statusLabels } from '@/types/ticketPresentation'
import { ErrorState, LoadingState, TicketRows } from '@/components/TicketUI'
import { Button } from '@/components/ui/button'
import { StatCard } from '@/components/patterns/StatCard'
import { PageHeader } from '@/components/patterns/PageHeader'
import { TableCard, TableCardHeader, TableCardToolbar } from '@/components/patterns/TableCard'
import { EmptyState } from '@/components/patterns/EmptyState'
import { FilterTabs } from '@/components/patterns/FilterTabs'
import { FilterPopover } from '@/components/patterns/FilterPopover'
import { SearchInput } from '@/components/patterns/SearchInput'
import { cn } from '@/lib/utils'

const stats = [
  ['Active requests', 'bg-primary'],
  ['Waiting for you', 'bg-warning'],
  ['Ready to close', 'bg-success'],
] as const
const tabs = [
  ['all', 'All requests'],
  ['active', 'Open'],
  ['waiting', 'Waiting on me'],
  ['finished', 'Resolved & closed'],
  ['following', 'Following'],
] as const

export function EmployeeTicketsPage({
  overview = false,
}: {
  overview?: boolean
}) {
  const user = useAppSelector((state) => state.auth.user)
  const filters = useListFilters()
  const query = filters.get('search')
  const filter = filters.get('state') || 'all'
  const statuses = filters.getMany('status') as TicketStatus[]
  const search = useDebouncedValue(query)
  const resource = useNumberedList<TicketSummary>('/tickets', {
    queue: filter === 'following' ? 'watching' : 'requests',
    search: search || undefined,
    statuses:
      filter === 'waiting'
        ? undefined
        : statuses.length
          ? statuses.join(',')
          : undefined,
    needsReply: filter === 'waiting' ? 'true' : undefined,
    active:
      overview || filter === 'active'
        ? 'true'
        : filter === 'finished'
          ? 'false'
          : undefined,
  }, overview ? 5 : undefined)
  const finished = useResource(
    useCallback(
      async (signal: AbortSignal) =>
        overview
          ? (await api.get<NumberedPage<TicketSummary>>('/tickets', { params: { queue: 'requests', active: 'false', pageSize: 5 }, signal })).data.items
          : [],
      [overview],
    ),
  )
  const summary = useResource(getRequesterSummary)
  const options = useResource(getTicketOptions)
  const { items: tickets, error, loading } = resource
  const reload = () => {
    if (overview) finished.reload()
    resource.reload()
    summary.reload()
  }
  const refreshList = useEffectEvent(reload)
  useEffect(() => {
    const refresh = () => refreshList()
    window.addEventListener(OWN_REQUESTS_CHANGED, refresh)
    return () => window.removeEventListener(OWN_REQUESTS_CHANGED, refresh)
  }, [])
  const visible = tickets
  const counts = summary.data?.counts
  const searching = !!(query || statuses.length || filter !== 'all')
  const newRequest = (variant: 'default' | 'secondary') => (
    <Button asChild variant={variant}>
      <Link to="/tickets/new"><Plus className="size-4" aria-hidden="true" />New request</Link>
    </Button>
  )
  return (
    <RefreshSurface busy={resource.refreshing}><div className="grid gap-6">
      <PageHeader
        title={overview ? `Hello, ${user?.displayName ?? 'there'}.` : 'My requests'}
        description={overview ? 'Your recent requests and updates.' : 'Track your requests and reply to support.'}
        actions={newRequest('default')}
      />
      {summary.loading && !summary.data ? <SkeletonState variant="cards" label="Loading ticket summary..." /> : (
        <section className="ticket-stats grid grid-cols-2 gap-3 max-md:[&>:last-child]:col-span-2 md:grid-cols-3" aria-label="Ticket summary">
          {stats.map(([label, dot], index) => (
            <StatCard
              key={label}
              label={
                <span className="flex items-center gap-2">
                  <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', dot)} />
                  {label}
                </span>
              }
              value={counts ? counts[index] : '—'}
            />
          ))}
        </section>
      )}
      <TableCard>
        {overview ? (
          <TableCardHeader title="Active" count={resource.total} actions={resource.total > tickets.length && <Link className="text-label text-primary no-underline hover:underline" to="/tickets?state=active">See all {resource.total}</Link>} />
        ) : (
          <>
            <h2 className="sr-only">Your requests</h2>
            <FilterTabs label="Ticket filters" className="pt-1" value={filter as (typeof tabs)[number][0]} options={tabs} onChange={(value) => filters.set('state', value)} />
            <TableCardToolbar>
              <SearchInput
                wrapperClassName="sm:max-w-[320px]"
                aria-label="Search tickets"
                value={query}
                maxLength={120}
                onChange={(event) => filters.set('search', event.target.value)}
                placeholder="Search by title or ticket number"
              />
              <FilterPopover label="Filter by ticket status" title="Status" allLabel="All statuses" selected={statuses} onChange={values => filters.setMany('status', values)} options={ticketStatuses.map(value => ({ value, label: value === 'WAITING_FOR_EMPLOYEE' ? 'Waiting for you' : statusLabels[value] }))} />
            </TableCardToolbar>
          </>
        )}
        {loading && !tickets.length ? (
          <div className="p-6"><LoadingState /></div>
        ) : error && !tickets.length ? (
          <div className="p-6"><ErrorState error={error} onRetry={reload} /></div>
        ) : visible.length ? (
          <TicketRows tickets={visible} categories={options.data?.categories} />
        ) : (
          <EmptyState
            title={searching ? 'No matching requests' : overview ? 'No active requests' : 'No requests yet'}
            description={searching ? 'Try a different search or filter.' : 'Create one when you need help from support.'}
            action={!searching && newRequest('secondary')}
          />
        )}
        {!overview && <Pagination page={resource.page} pageSize={resource.pageSize} total={resource.total} busy={resource.refreshing} onPageChange={resource.setPage} label="Request pages" />}
      </TableCard>
      {overview && !!finished.data?.length && (
        <TableCard>
          <TableCardHeader title="Finished recently" />
          <TicketRows tickets={finished.data} categories={options.data?.categories} />
          <Link className="list-footer flex min-h-11 items-center justify-center gap-2 border-t border-border bg-surface-2 text-label text-primary no-underline outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" to="/tickets">
            View all requests <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </TableCard>
      )}
    </div></RefreshSurface>
  )
}
