import { SkeletonState } from '@/components/Skeleton'
import { RefreshSurface } from '@/components/RefreshSurface'
import { Plus, Search, ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { usePagedList, useDebouncedValue } from '@/hooks/usePagedList'
import { useListFilters } from '@/hooks/useListFilters'
import { ListContinuation } from '@/components/ListContinuation'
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
import {
  EmptyState,
  ErrorState,
  LoadingState,
  TicketRows,
} from '@/components/TicketUI'
import { MultiSelectFilter } from '@/components/MultiSelectFilter'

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
  const resource = usePagedList<TicketSummary>('/tickets', {
    queue: filter === 'following' ? 'watching' : 'requests',
    search: search || undefined,
    statuses:
      filter === 'waiting'
        ? 'WAITING_FOR_EMPLOYEE'
        : statuses.length
          ? statuses.join(',')
          : undefined,
    active:
      filter === 'active'
        ? 'true'
        : filter === 'finished'
          ? 'false'
          : undefined,
    limit: overview ? 5 : 25,
  })
  const summary = useResource(getRequesterSummary)
  const options = useResource(getTicketOptions)
  const { items: tickets, error, loading } = resource
  const reload = () => {
    resource.reload()
    summary.reload()
  }
  const visible = tickets
  const counts = summary.data?.counts
  const searching = !!(query || statuses.length || filter !== 'all')
  return (
    <RefreshSurface busy={!!(loading && tickets.length)}><div className="ticket-workspace">
      <header className="page-heading">
        <div>
          <h1>
            {overview
              ? `Hello, ${user?.displayName ?? 'there'}.`
              : 'My Requests'}
          </h1>
          <p className="muted">
            {overview
              ? 'Your recent requests and updates.'
              : 'Track your requests and reply to support.'}
          </p>
        </div>
        <Link className="button primary" to="/tickets/new">
          <Plus size={18} />
          New request
        </Link>
      </header>
      {summary.loading && !summary.data ? <SkeletonState variant="cards" label="Loading ticket summary..." /> : (<section className="ticket-stats" aria-label="Ticket summary">
        {['Active requests', 'Waiting for you', 'Ready to close'].map(
          (label, index) => (
            <div className="stat-card" key={label}>
              <span>{label}</span>
              <strong>{counts ? counts[index] : '-'}</strong>
            </div>
          ),
        )}
      </section>)}
      <section className="panel">
        <div className="list-heading">
          <h2>{overview ? 'Recent requests' : 'Your requests'}</h2>
        </div>
        {!overview && (
          <>
            <div className="ticket-tabs" aria-label="Ticket filters">
              {[
                ['all', 'All requests'],
                ['active', 'Open'],
                ['waiting', 'Waiting on me'],
                ['finished', 'Resolved & closed'],
                ['following', 'Following'],
              ].map(([value, label]) => (
                <button
                  key={value}
                  className={filter === value ? 'selected' : ''}
                  aria-pressed={filter === value}
                  onClick={() => filters.set('state', value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="list-filters">
              <label className="search-field">
                <Search size={18} />
                <input
                  aria-label="Search tickets"
                  value={query}
                  maxLength={120}
                  onChange={(event) =>
                    filters.set('search', event.target.value)
                  }
                  placeholder="Search by title or ticket number"
                />
              </label>
              <MultiSelectFilter label="Filter by ticket status" allLabel="All statuses" selected={statuses} onChange={values => filters.setMany('status', values)} options={ticketStatuses.map(value => ({ value, label: value === 'WAITING_FOR_EMPLOYEE' ? 'Waiting for you' : statusLabels[value] }))} />
            </div>
          </>
        )}
        {loading && !tickets.length ? (
          <LoadingState />
        ) : error && !tickets.length ? (
          <ErrorState error={error} onRetry={reload} />
        ) : visible.length ? (
          <TicketRows tickets={visible} categories={options.data?.categories} />
        ) : (
          <EmptyState
            title={searching ? 'No matching requests' : 'No requests yet'}
          >
            <p className="muted">
              {searching
                ? 'Try a different search or filter.'
                : 'Create a request when you need help from support.'}
            </p>
            {!searching && (
              <Link className="button secondary" to="/tickets/new">
                New request
              </Link>
            )}
          </EmptyState>
        )}
        {!overview && <ListContinuation resource={resource} />}
        {overview && !!tickets?.length && (
          <Link className="list-footer" to="/tickets">
            View all requests <ArrowRight size={16} />
          </Link>
        )}
      </section>
      <p className="quiet-note">
        Only tickets you requested appear in this workspace.
      </p>
    </div></RefreshSurface>
  )
}
