import { MultiSelectFilter } from '@/components/MultiSelectFilter'
import { ticketPriorities, ticketStatuses, type TicketPriority, type TicketStatus } from '@/types/tickets'
import { statusLabels } from '@/types/ticketPresentation'
import { SavedViews } from '@/components/SavedViews'
import type { SavedViewFilters, TicketSort } from '@/services/ticketViews.service'

/** URL params that make up a saved view. */
const VIEW_PARAMS = ['all', 'queue', 'status', 'priority', 'category', 'sla', 'rating', 'stale', 'sort', 'search']
const sortLabels: Record<TicketSort, string> = {
  urgent: 'Most urgent first',
  newest: 'Newest first',
  oldest: 'Oldest first',
  activity: 'Recently active first',
  quiet: 'Longest without activity first',
  priority: 'Highest priority first',
}
import { SkeletonState } from '@/components/Skeleton'
import { RefreshSurface } from '@/components/RefreshSurface'
import { useCallback, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { BulkActionBar } from '@/components/BulkActionBar'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { getWorkspace } from '@/services/operations.service'
import { getTicketSummary, getTicketOptions } from '@/services/tickets.service'
import { usePagedList, useDebouncedValue } from '@/hooks/usePagedList'
import { useListFilters } from '@/hooks/useListFilters'
import { ListContinuation } from '@/components/ListContinuation'
import type { TicketSummary } from '@/types/tickets'
import type { Subtask } from '@/types/operations'
import {
  ErrorState,
  LoadingState,
  EmptyState,
  TicketRows,
} from '@/components/TicketUI'
import { SubtaskRows } from '@/components/SubtaskUI'
export function OperationalWorkspacePage({
  view = 'mine',
  overview = false,
}: {
  view?: 'intake' | 'mine' | 'team' | 'subtasks'
  overview?: boolean
}) {
  const user = useAppSelector((state) => state.auth.user)!
  const manager = user.role === 'MANAGER'
  const filters = useListFilters()
  const all = filters.get('all') === 'true'
  const query = filters.get('search')
  const search = useDebouncedValue(query)
  const rating = view === 'intake' || view === 'subtasks' ? '' : filters.get('rating')
  const priorities = view === 'subtasks' ? [] : (filters.getMany('priority') as TicketPriority[])
  const sla = view === 'subtasks' ? '' : filters.get('sla')
  const ticketsView = view !== 'subtasks' && !overview
  const sort = ticketsView ? (filters.get('sort') as TicketSort | '') : ''
  const stale = ticketsView && filters.get('stale') === 'true'
  const statuses = ticketsView ? (filters.getMany('status') as TicketStatus[]) : []
  const category = ticketsView ? Number(filters.get('category')) || undefined : undefined
  const currentView: SavedViewFilters = {
    ...(all ? { all: true } : {}),
    ...(filters.get('queue') ? { queue: filters.get('queue') as SavedViewFilters['queue'] } : {}),
    ...(statuses.length ? { statuses } : {}),
    ...(priorities.length ? { priorities } : {}),
    ...(category ? { categoryId: category } : {}),
    ...(sla ? { sla: sla as SavedViewFilters['sla'] } : {}),
    ...(rating ? { rating: rating as SavedViewFilters['rating'] } : {}),
    ...(stale ? { stale: true } : {}),
    ...(sort ? { sort } : {}),
  }
  const applyView = (saved: SavedViewFilters) =>
    filters.replace(VIEW_PARAMS, {
      all: saved.all ? 'true' : undefined,
      queue: saved.queue,
      status: saved.statuses,
      priority: saved.priorities,
      category: saved.categoryId ? String(saved.categoryId) : undefined,
      sla: saved.sla,
      rating: saved.rating,
      stale: saved.stale ? 'true' : undefined,
      sort: saved.sort,
    })
  const workspace = useResource(getWorkspace)
  const options = useResource(
    useCallback(
      (signal: AbortSignal) =>
        view === 'subtasks' ? Promise.resolve(null) : getTicketOptions(signal),
      [view],
    ),
  )
  const summary = useResource(
    useCallback(
      (signal: AbortSignal) =>
        overview ? getTicketSummary(signal) : Promise.resolve({ counts: [] }),
      [overview],
    ),
  )
  const tickets = usePagedList<TicketSummary>(
    view === 'subtasks' ? null : '/tickets',
    {
      queue:
        view === 'intake'
          ? 'intake'
          : view === 'team'
            ? 'team'
            : filters.get('queue') || 'mine',
      active: all || rating || statuses.length ? undefined : 'true',
      search: search || undefined,
      rating: rating || undefined,
      priorities: priorities.length ? priorities.join(',') : undefined,
      sla: sla || undefined,
      sort: sort || undefined,
      stale: stale ? 'true' : undefined,
      statuses: statuses.length ? statuses.join(',') : undefined,
      categoryId: category,
    },
  )
  const tasks = usePagedList<Subtask>(
    view === 'subtasks' ? '/tickets/subtasks' : null,
    {
      currentWork: all ? undefined : 'true',
      search: search || undefined,
    },
  )
  const led = workspace.data?.ledTeams ?? []
  const visible = tickets.items
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(new Set())
  const selectable = ticketsView && view !== 'intake'
  const selected = selectable ? visible.filter((ticket) => selectedIds.has(ticket.id)) : []
  const toggle = (id: number) =>
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const allSelected = visible.length > 0 && selected.length === visible.length
  const title = overview
    ? 'Support overview'
    : view === 'intake'
      ? 'New ticket intake'
      : view === 'team'
        ? 'Led-team tickets'
        : view === 'subtasks'
          ? 'Subtasks'
          : manager
            ? 'My Work'
            : 'Work'
  const resource = view === 'subtasks' ? tasks : tickets
  const loading = resource.loading || workspace.loading
  const error = resource.error || workspace.error
  const reload = () => {
    tickets.reload()
    workspace.reload()
    tasks.reload()
    summary.reload()
  }
  return (
    <RefreshSurface busy={!!(loading && resource.items.length)}><div className="ticket-workspace">
      <header className="page-heading">
        <div>
          <h1>{title}</h1>
          <p className="muted">
            {view === 'intake'
              ? 'Take responsibility before routing or working a request.'
              : view === 'subtasks'
                ? 'Assigned and team work items.'
                : view === 'team'
                  ? 'Tickets routed to Teams you lead.'
                  : 'Tickets assigned to you and work you collaborate on.'}
          </p>
        </div>
      </header>
      <nav className="queue-tabs" aria-label="Work queues">
        {manager && <NavLink to="/work/intake">New ticket intake</NavLink>}
        <NavLink to="/work/tickets">
          {manager ? 'My Work' : 'Assigned and collaborating tickets'}
        </NavLink>
        {led.length > 0 && <NavLink to="/work/team">Led-team tickets</NavLink>}
        <NavLink to="/work/subtasks">Subtasks</NavLink>
      </nav>
      {overview && (
        summary.loading && !summary.data ? <SkeletonState variant="cards" label="Loading operational summary..." /> : (<section className="ticket-stats" aria-label="Operational counts">
          <div className="stat-card">
            <span>
              {manager
                ? 'Unowned intake'
                : 'Active assigned and collaborating work'}
            </span>
            <strong>{summary.data?.counts[0] ?? '-'}</strong>
          </div>
          <div className="stat-card">
            <span>
              {manager ? 'My active tickets' : 'Active led-team tickets'}
            </span>
            <strong>{summary.data?.counts[1] ?? '-'}</strong>
          </div>
          <div className="stat-card">
            <span>Incomplete subtasks</span>
            <strong>{summary.data?.counts[2] ?? '-'}</strong>
          </div>
        </section>)
      )}
      {overview && !!tasks.error && (
        <ErrorState error={tasks.error} onRetry={tasks.reload} />
      )}
      <section className="panel">
        <div className="list-heading">
          <h2>{overview ? 'My active tickets' : title}</h2>
          {view !== 'intake' && !overview && (
            <label className="check-option">
              <input
                type="checkbox"
                checked={all}
                onChange={(event) =>
                  filters.set('all', event.target.checked ? 'true' : '')
                }
              />
              {view === 'subtasks'
                ? 'Include completed and historical work'
                : 'Include resolved, closed and cancelled'}
            </label>
          )}
        </div>
        {ticketsView && (
          <SavedViews
            page={view === 'intake' ? 'intake' : view === 'team' ? 'team' : 'mine'}
            current={currentView}
            onApply={applyView}
          />
        )}
        {
          <div className="list-filters">
            <label className="search-field">
              <input
                aria-label="Search work tickets"
                value={query}
                maxLength={120}
                onChange={(event) => filters.set('search', event.target.value)}
                placeholder="Search by title or ticket number"
              />
            </label>
            {view !== 'subtasks' && !overview && (
              <MultiSelectFilter
                label="Filter by priority"
                allLabel="All priorities"
                selected={priorities}
                onChange={(values) => filters.setMany('priority', values)}
                options={ticketPriorities.map((value) => ({
                  value,
                  label: value[0] + value.slice(1).toLowerCase(),
                }))}
              />
            )}
            {view !== 'subtasks' && !overview && (
              <select
                aria-label="Filter by response target"
                value={sla}
                onChange={(event) => filters.set('sla', event.target.value)}
              >
                <option value="">Any due time</option>
                <option value="overdue">Overdue</option>
                <option value="due_soon">Due soon</option>
              </select>
            )}
            {ticketsView && (
              <MultiSelectFilter
                label="Filter by status"
                allLabel={all ? 'All statuses' : 'Active statuses'}
                selected={statuses}
                onChange={(values) => filters.setMany('status', values)}
                options={ticketStatuses.map((value) => ({
                  value,
                  label: statusLabels[value],
                }))}
              />
            )}
            {ticketsView && (
              <select
                aria-label="Filter by category"
                value={category ?? ''}
                onChange={(event) => filters.set('category', event.target.value)}
              >
                <option value="">All categories</option>
                {(options.data?.categories ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            )}
            {ticketsView && (
              <label className="check-option">
                <input
                  type="checkbox"
                  checked={stale}
                  onChange={(event) =>
                    filters.set('stale', event.target.checked ? 'true' : '')
                  }
                />
                No recent activity
              </label>
            )}
            {ticketsView && (
              <select
                aria-label="Sort tickets"
                value={sort}
                onChange={(event) => filters.set('sort', event.target.value)}
              >
                <option value="">{sortLabels.urgent}</option>
                {(Object.keys(sortLabels) as TicketSort[])
                  .filter((key) => key !== 'urgent')
                  .map((key) => (
                    <option key={key} value={key}>
                      {sortLabels[key]}
                    </option>
                  ))}
              </select>
            )}
            {view !== 'intake' && view !== 'subtasks' && !overview && (
              <select
                aria-label="Filter by rating"
                value={rating}
                onChange={(event) => filters.set('rating', event.target.value)}
              >
                <option value="">Any rating</option>
                <option value="low">Low (1–2 stars)</option>
                <option value="neutral">Okay (3 stars)</option>
                <option value="high">High (4–5 stars)</option>
                <option value="unrated">Resolved, not rated</option>
              </select>
            )}
          </div>
        }
        {!manager && view === 'mine' && (
          <select
            aria-label="Ticket queue filter"
            value={filters.get('queue')}
            onChange={(e) => filters.set('queue', e.target.value)}
          >
            <option value="">Assigned and collaborating</option>
            <option value="primary">Primary assignments</option>
            <option value="collaboration">Collaboration</option>
          </select>
        )}
        {loading && !resource.items.length ? (
          <LoadingState />
        ) : error && !resource.items.length ? (
          <ErrorState error={error} onRetry={reload} />
        ) : view === 'subtasks' ? (
          tasks.items.length ? (
            <SubtaskRows subtasks={tasks.items} />
          ) : (
            <EmptyState title={query ? 'No matching subtasks' : 'No subtasks in this queue'}>
              <p>{query ? 'Try a different search.' : 'Assigned and team work items will appear here.'}</p>
            </EmptyState>
          )
        ) : visible.length ? (
          <>
          {selectable && (
            <label className="bulk-select-all">
              <input
                type="checkbox"
                aria-label="Select all shown tickets"
                checked={allSelected}
                onChange={() => setSelectedIds(allSelected ? new Set() : new Set(visible.slice(0, 50).map((ticket) => ticket.id)))}
              />
              Select all shown{visible.length > 50 ? ' (first 50)' : ''}
            </label>
          )}
          {selected.length > 0 && (
            <BulkActionBar
              selected={selected}
              canLead={manager || led.length > 0}
              onClear={() => setSelectedIds(new Set())}
              onApplied={(outcome) => {
                setSelectedIds(new Set(outcome.results.filter((result) => !result.ok).map((result) => result.id)))
                tickets.reload()
              }}
            />
          )}
          <TicketRows
            selection={selectable ? { selected: selectedIds, toggle } : undefined}
            tickets={visible}
            categories={options.data?.categories}
            basePath="/work/tickets"
            origin={view === 'intake' ? 'intake' : view === 'team' ? 'team' : view === 'mine' ? 'mine' : undefined}
          />
          </>
        ) : (
          <EmptyState title={query ? 'No matching tickets' : view === 'team' && !led.length ? 'No led Teams' : 'No tickets in this queue'}>
            <p>
              {view === 'team' && !led.length
                ? 'You do not currently lead a team.'
                : 'Try another queue or filter.'}
            </p>
          </EmptyState>
        )}
        <ListContinuation resource={resource} />
      </section>
      {led.length > 0 && (
        <p className="quiet-note">
          Currently leading: {led.map((item) => item.name).join(', ')}. Team
          membership alone does not grant ticket access.
        </p>
      )}
    </div></RefreshSurface>
  )
}
