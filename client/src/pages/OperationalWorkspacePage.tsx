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
import { RefreshSurface } from '@/components/RefreshSurface'
import { useCallback, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { BulkActionBar } from '@/components/BulkActionBar'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { getWorkspace } from '@/services/operations.service'
import { getTicketOptions } from '@/services/tickets.service'
import { usePagedList, useDebouncedValue } from '@/hooks/usePagedList'
import { useListFilters } from '@/hooks/useListFilters'
import { TicketExportDialog } from '@/components/DataExports'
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
import { PersonFilter } from '@/components/PersonFilter'
import api from '@/services/api'

/** Filters only the all-tickets list has, with their URL params. */
const PERSON_FILTERS = [
  { param: 'agent', kind: 'agent', label: 'Agent', query: 'assignedAgentId' },
  { param: 'manager', kind: 'manager', label: 'Manager', query: 'assignedManagerId' },
  { param: 'requester', kind: 'requester', label: 'Requester', query: 'requesterId' },
] as const
const getTeams = async (signal: AbortSignal) =>
  (await api.get<{ id: number; name: string }[]>('/ticket-options/teams', { signal })).data
export function OperationalWorkspacePage({
  view = 'mine',
}: {
  view?: 'intake' | 'mine' | 'team' | 'subtasks' | 'all'
}) {
  const user = useAppSelector((state) => state.auth.user)!
  const manager = user.role === 'MANAGER'
  const admin = user.role === 'ADMIN' || user.role === 'SUPER_ADMIN'
  const everything = view === 'all'
  const filters = useListFilters()
  const all = filters.get('all') === 'true'
  const query = filters.get('search')
  const search = useDebouncedValue(query)
  const rating = view === 'intake' || view === 'subtasks' ? '' : filters.get('rating')
  const priorities = view === 'subtasks' ? [] : (filters.getMany('priority') as TicketPriority[])
  const sla = view === 'subtasks' ? '' : filters.get('sla')
  const ticketsView = view !== 'subtasks'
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
  // Admins have no work queues, so no workspace summary to load.
  const workspace = useResource(
    useCallback(
      (signal: AbortSignal) =>
        admin ? Promise.resolve({ ledTeams: [] }) : getWorkspace(signal),
      [admin],
    ),
  )
  const teams = useResource(
    useCallback(
      (signal: AbortSignal) => (everything ? getTeams(signal) : Promise.resolve([])),
      [everything],
    ),
  )
  const team = everything ? Number(filters.get('team')) || undefined : undefined
  const people = Object.fromEntries(
    PERSON_FILTERS.map(({ param, query }) => [
      query,
      everything ? Number(filters.get(param)) || undefined : undefined,
    ]),
  )
  const createdFrom = everything ? filters.get('from') : ''
  const createdTo = everything ? filters.get('to') : ''
  const options = useResource(
    useCallback(
      (signal: AbortSignal) =>
        view === 'subtasks' ? Promise.resolve(null) : getTicketOptions(signal),
      [view],
    ),
  )
  const listQuery = {
      queue:
        view === 'intake'
          ? 'intake'
          : view === 'team'
            ? 'team'
            : everything
              ? 'all'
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
      teamId: team,
      ...people,
      createdFrom: createdFrom || undefined,
      createdTo: createdTo || undefined,
  }
  const tickets = usePagedList<TicketSummary>(view === 'subtasks' ? null : '/tickets', listQuery)
  const [exporting, setExporting] = useState(false)
  /** Managers and administrators export what All tickets shows. */
  const canExport = everything && (manager || admin)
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
  const selectable = ticketsView && view !== 'intake' && !everything
  const selected = selectable ? visible.filter((ticket) => selectedIds.has(ticket.id)) : []
  const toggle = (id: number) =>
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const allSelected = visible.length > 0 && selected.length === visible.length
  const title = everything
    ? 'All tickets'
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
  }
  return (
    <RefreshSurface busy={!!(loading && resource.items.length)}><div className="ticket-workspace">
      <header className="page-heading">
        <div>
          <h1>{title}</h1>
          <p className="muted">
            {everything
              ? admin
                ? 'Every ticket in the service desk, read-only.'
                : 'Every ticket in the service desk. Only the people working on a ticket can change it.'
              : view === 'intake'
              ? 'Take responsibility before routing or working a request.'
              : view === 'subtasks'
                ? 'Assigned and team work items.'
                : view === 'team'
                  ? 'Tickets routed to Teams you lead.'
                  : 'Tickets assigned to you and work you collaborate on.'}
          </p>
        </div>
        {canExport && (
          <button type="button" className="button secondary" onClick={() => setExporting(true)}>
            Export these tickets
          </button>
        )}
      </header>
      {exporting && (
        <TicketExportDialog
          filters={Object.fromEntries(
            Object.entries(listQuery).filter(
              (entry): entry is [string, string | number] =>
                entry[1] !== undefined && entry[0] !== 'queue' && entry[0] !== 'sort',
            ),
          )}
          onClose={() => setExporting(false)}
        />
      )}
      {!admin && <nav className="queue-tabs" aria-label="Work queues">
        {manager && <NavLink to="/work/intake">New ticket intake</NavLink>}
        <NavLink to="/work/tickets">
          {manager ? 'My Work' : 'Assigned and collaborating tickets'}
        </NavLink>
        {led.length > 0 && <NavLink to="/work/team">Led-team tickets</NavLink>}
        <NavLink to="/work/subtasks">Subtasks</NavLink>
        <NavLink to="/work/all">All tickets</NavLink>
      </nav>}
      <section className="panel">
        <div className="list-heading">
          <h2>{title}</h2>
          {view !== 'intake' && (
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
        {ticketsView && !everything && (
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
            {view !== 'subtasks' && (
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
            {view !== 'subtasks' && (
              <select
                aria-label="Filter by response target"
                value={sla}
                onChange={(event) => filters.set('sla', event.target.value)}
              >
                <option value="">Any due time</option>
                <option value="overdue">Overdue</option>
                <option value="due_soon">Due soon</option>
                <option value="due_today">Due today</option>
              </select>
            )}
            {ticketsView && (
              <MultiSelectFilter
                label="Filter by status"
                allLabel={all ? 'All statuses' : 'Active statuses'}
                selected={statuses}
                onChange={(values) => filters.setMany('status', values)}
                options={ticketStatuses.filter((value) => value !== 'PENDING_APPROVAL').map((value) => ({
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
            {view !== 'intake' && view !== 'subtasks' && !admin && (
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
        {everything && (
          <div className="list-filters all-ticket-filters">
            <select
              aria-label="Filter by team"
              value={team ?? ''}
              onChange={(event) => filters.set('team', event.target.value)}
            >
              <option value="">All teams</option>
              {(teams.data ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {PERSON_FILTERS.map(({ param, kind, label, query }) => (
              <PersonFilter
                key={param}
                kind={kind}
                label={label}
                value={people[query]}
                onChange={(id) => filters.set(param, id ? String(id) : '')}
              />
            ))}
            <label className="date-filter">
              Created from
              <input
                type="date"
                value={createdFrom}
                max={createdTo || undefined}
                onChange={(event) => filters.set('from', event.target.value)}
              />
            </label>
            <label className="date-filter">
              to
              <input
                type="date"
                value={createdTo}
                min={createdFrom || undefined}
                onChange={(event) => filters.set('to', event.target.value)}
              />
            </label>
          </div>
        )}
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
            basePath={admin ? '/admin/tickets' : '/work/tickets'}
            origin={everything ? (admin ? 'admin' : 'all') : view === 'intake' ? 'intake' : view === 'team' ? 'team' : view === 'mine' ? 'mine' : undefined}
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
          Currently leading: {led.map((item) => item.name).join(', ')}. Leading a
          team doesn't make its tickets yours to work.
        </p>
      )}
    </div></RefreshSurface>
  )
}
