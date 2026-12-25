import { FilterPopover } from '@/components/patterns/FilterPopover'
import { SearchInput } from '@/components/patterns/SearchInput'
import { PageHeader } from '@/components/patterns/PageHeader'
import { TableCard, TableCardToolbar } from '@/components/patterns/TableCard'
import { EmptyState as ListEmptyState } from '@/components/patterns/EmptyState'
import { NativeSelect } from '@/components/ui/native-select'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/Modal'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { cn } from '@/lib/utils'
import { ListFilter, SearchX } from 'lucide-react'
import { ticketPriorities, ticketStatuses, type TicketPriority, type TicketStatus } from '@/types/tickets'
import { statusLabels } from '@/types/ticketPresentation'
import { SavedViewPills, SaveViewButton } from '@/components/SavedViews'
import { useSavedViews } from '@/hooks/useSavedViews'
import type { SavedViewFilters, TicketSort } from '@/services/ticketViews.service'

const VIEW_PARAMS = ['all', 'noAgent', 'team', 'status', 'priority', 'category', 'sla', 'rating', 'stale', 'sort', 'search']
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
import { BulkActionBar } from '@/components/BulkActionBar'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { useTakeSubtask, useTakeTicket } from '@/hooks/useTake'
import { toast } from 'sonner'
import { AssignmentDialog } from '@/components/AssignmentDialog'
import { TakeTicketDialog } from '@/components/TakeTicketDialog'
import { Switch } from '@/components/ui/switch'
import { getWorkspace } from '@/services/operations.service'
import { getTicketOptions } from '@/services/tickets.service'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { useNumberedList } from '@/hooks/useNumberedList'
import { Pagination } from '@/components/patterns/Pagination'
import { useListFilters } from '@/hooks/useListFilters'
import { TicketExportDialog } from '@/components/DataExports'
import type { TicketSummary } from '@/types/tickets'
import type { Subtask } from '@/types/operations'
import {
  ErrorState,
  LoadingState,
} from '@/components/TicketUI'
import { SubtaskTable } from '@/components/SubtaskUI'
import { TicketTable } from '@/components/TicketTable'
import { Notice } from '@/components/patterns/Notice'
import type { BulkOutcome } from '@/services/bulk.service'
import { PersonFilter } from '@/components/PersonFilter'
import api from '@/services/api'

const PERSON_FILTERS = [
  { param: 'agent', kind: 'agent', label: 'Agent', query: 'assignedAgentId' },
  { param: 'requester', kind: 'requester', label: 'Requester', query: 'requesterId' },
] as const
const getTeams = async (signal: AbortSignal) =>
  (await api.get<{ id: number; name: string }[]>('/ticket-options/teams', { signal })).data
export function OperationalWorkspacePage({
  view = 'mine',
}: {
  view?: 'unassigned' | 'mine' | 'team' | 'subtasks' | 'all'
}) {
  const user = useAppSelector((state) => state.auth.user)!
  const manager = user.role === 'MANAGER'
  const admin = user.role === 'ADMIN' || user.role === 'SUPER_ADMIN'
  const everything = view === 'all'
  const unassigned = view === 'unassigned'
  const myTeam = view === 'team'
  const filters = useListFilters()
  const all = filters.get('all') === 'true'
  const query = filters.get('search')
  const search = useDebouncedValue(query)
  const rating = unassigned || view === 'subtasks' ? '' : filters.get('rating')
  const priorities = view === 'subtasks' ? [] : (filters.getMany('priority') as TicketPriority[])
  const sla = view === 'subtasks' ? '' : filters.get('sla')
  const ticketsView = view !== 'subtasks'
  const sort = ticketsView ? (filters.get('sort') as TicketSort | '') : ''
  const stale = ticketsView && filters.get('stale') === 'true'
  const statuses = ticketsView ? (filters.getMany('status') as TicketStatus[]) : []
  const category = ticketsView ? Number(filters.get('category')) || undefined : undefined
  const noAgent = (myTeam || everything) && filters.get('noAgent') === 'true'
  const team = everything || myTeam ? Number(filters.get('team')) || undefined : undefined
  const currentView: SavedViewFilters = {
    ...(all ? { all: true } : {}),
    ...(noAgent ? { noAgent: true } : {}),
    ...(myTeam && team ? { teamId: team } : {}),
    ...(statuses.length ? { statuses } : {}),
    ...(priorities.length ? { priorities } : {}),
    ...(category ? { categoryId: category } : {}),
    ...(sla ? { sla: sla as SavedViewFilters['sla'] } : {}),
    ...(rating ? { rating: rating as SavedViewFilters['rating'] } : {}),
    ...(stale ? { stale: true } : {}),
    ...(sort ? { sort } : {}),
    ...(query.trim() ? { search: query.trim() } : {}),
  }
  const views = useSavedViews(ticketsView && !everything ? (unassigned ? 'unassigned' : myTeam ? 'team' : 'assigned') : null, currentView)
  const [failed, setFailed] = useState<BulkOutcome | null>(null)
  const applyView = (saved: SavedViewFilters) =>
    filters.replace(VIEW_PARAMS, {
      all: saved.all ? 'true' : undefined,
      noAgent: saved.noAgent ? 'true' : undefined,
      team: saved.teamId ? String(saved.teamId) : undefined,
      status: saved.statuses,
      priority: saved.priorities,
      category: saved.categoryId ? String(saved.categoryId) : undefined,
      sla: saved.sla,
      rating: saved.rating,
      stale: saved.stale ? 'true' : undefined,
      sort: saved.sort,
      search: saved.search,
    })
  const workspace = useResource(
    useCallback(
      (signal: AbortSignal) =>
        admin ? Promise.resolve({ teams: [] }) : getWorkspace(signal),
      [admin],
    ),
  )
  const teams = useResource(
    useCallback(
      (signal: AbortSignal) => (everything ? getTeams(signal) : Promise.resolve([])),
      [everything],
    ),
  )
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
        unassigned
          ? 'unassigned'
          : myTeam
            ? 'team'
            : everything
              ? 'all'
              : 'assigned',
      active: all || rating || statuses.length ? undefined : 'true',
      search: search || undefined,
      rating: rating || undefined,
      priorities: priorities.length ? priorities.join(',') : undefined,
      sla: sla || undefined,
      sort: sort || undefined,
      stale: stale ? 'true' : undefined,
      statuses: statuses.length ? statuses.join(',') : undefined,
      categoryId: category,
      noAgent: noAgent ? 'true' : undefined,
      teamId: team,
      ...people,
      createdFrom: createdFrom || undefined,
      createdTo: createdTo || undefined,
  }
  const tickets = useNumberedList<TicketSummary>(view === 'subtasks' ? null : '/tickets', listQuery)
  const [exporting, setExporting] = useState(false)
  const canExport = everything && (manager || admin)
  const tasks = useNumberedList<Subtask>(
    view === 'subtasks' ? '/tickets/subtasks' : null,
    {
      currentWork: all ? undefined : 'true',
      search: search || undefined,
    },
  )
  const myTeams = workspace.data?.teams ?? []
  const reload = () => {
    tickets.reload()
    workspace.reload()
    tasks.reload()
  }
  const taking = useTakeTicket(myTeams, reload)
  const takingSubtask = useTakeSubtask(myTeams, reload)
  const [assigning, setAssigning] = useState<TicketSummary | null>(null)
  const unfiltered = views.plain
  const visible = tickets.items
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(new Set())
  const selectable = ticketsView && !everything
  const selected = selectable ? visible.filter((ticket) => selectedIds.has(ticket.id)) : []
  const toggle = (id: number) =>
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const toggleAll = () => setSelectedIds(allSelected ? new Set() : new Set(visible.slice(0, 50).map((ticket) => ticket.id)))
  const allSelected = visible.length > 0 && selected.length === visible.length
  const title = everything
    ? 'All tickets'
    : unassigned
      ? 'Unassigned'
      : myTeam
        ? 'My team'
        : view === 'subtasks'
          ? 'Subtasks'
          : 'My work'
  const resource = view === 'subtasks' ? tasks : tickets
  const refreshing = resource.refreshing
  const loading = resource.loading || workspace.loading
  const error = resource.error || workspace.error
  const moreCount = ticketsView
    ? [everything && team, ...Object.values(people), sla, rating, createdFrom, createdTo, everything && noAgent, stale ? 'yes' : '', all ? 'yes' : ''].filter(Boolean).length
    : 0
  const phone = useMediaQuery('(max-width: 639px)')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(moreCount > 0)
  const clearFilters = () =>
    filters.replace(['all', 'noAgent', 'status', 'priority', 'category', 'sla', 'rating', 'stale', 'search', 'team', 'agent', 'requester', 'from', 'to'], {})
  const checkbox = (label: string, checked: boolean, onChange: (checked: boolean) => void) => (
    <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-small text-foreground">
      <Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      {label}
    </label>
  )
  const includeAll = !unassigned &&
    checkbox(
      view === 'subtasks' ? 'Include finished work' : 'Include finished',
      all,
      (checked) => filters.set('all', checked ? 'true' : ''),
    )
  const staleBox = ticketsView && checkbox('No recent activity', stale, (checked) => filters.set('stale', checked ? 'true' : ''))
  const slaSelect = view !== 'subtasks' && (
    <NativeSelect
      wrapperClassName="w-[204px] max-sm:w-full"
      aria-label="Filter by response target"
      value={sla}
      onChange={(event) => filters.set('sla', event.target.value)}
    >
      <option value="">Any due time</option>
      <option value="overdue">Overdue</option>
      <option value="due_soon">Due soon</option>
      <option value="due_today">Due today</option>
    </NativeSelect>
  )
  const ratingSelect = !unassigned && view !== 'subtasks' && !admin && (
    <NativeSelect
      wrapperClassName="w-[204px] max-sm:w-full"
      aria-label="Filter by rating"
      value={rating}
      onChange={(event) => filters.set('rating', event.target.value)}
    >
      <option value="">Any rating</option>
      <option value="low">Low (1–2 stars)</option>
      <option value="neutral">Okay (3 stars)</option>
      <option value="high">High (4–5 stars)</option>
      <option value="unrated">Resolved, not rated</option>
    </NativeSelect>
  )
  const teamFilters = myTeam && (
    <>
      {myTeams.length > 1 && (
        <NativeSelect
          wrapperClassName="w-[190px] max-sm:w-full"
          aria-label="Filter by team"
          value={team ?? ''}
          onChange={(event) => filters.set('team', event.target.value)}
        >
          <option value="">All my teams</option>
          {myTeams.map((item) => (
            <option key={item.id} value={item.id}>{item.name}</option>
          ))}
        </NativeSelect>
      )}
      <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-small whitespace-nowrap text-foreground max-sm:min-h-11">
        <Switch aria-label="No agent yet" checked={noAgent} onCheckedChange={(on) => filters.set('noAgent', on ? 'true' : '')} />
        No agent yet
      </label>
    </>
  )
  const mainFilters = (
    <>
          {ticketsView && !unassigned && (
            <FilterPopover
              label="Filter by status"
              title="Status"
              allLabel={all ? 'Status: All' : 'Status: Active'}
              selected={statuses}
              onChange={(values) => filters.setMany('status', values)}
              options={ticketStatuses.filter((value) => value !== 'PENDING_APPROVAL').map((value) => ({
                value,
                label: statusLabels[value],
              }))}
            />
          )}
          {view !== 'subtasks' && (
            <FilterPopover
              label="Filter by priority"
              title="Priority"
              allLabel="All priorities"
              selected={priorities}
              onChange={(values) => filters.setMany('priority', values)}
              options={ticketPriorities.map((value) => ({
                value,
                label: value[0] + value.slice(1).toLowerCase(),
              }))}
            />
          )}
          {ticketsView && (
            <NativeSelect
              wrapperClassName="w-[160px] max-sm:w-full"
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
            </NativeSelect>
          )}
    </>
  )
  const sortSelect = (
    <>
          {ticketsView && (
            <NativeSelect
              wrapperClassName="w-[190px] max-sm:w-full sm:ml-auto"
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
            </NativeSelect>
          )}
    </>
  )
  const moreFilters = (
    <>
            <div className="flex flex-wrap items-end gap-3">
              {everything && (
              <NativeSelect
                wrapperClassName="w-[204px] max-sm:w-full"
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
              </NativeSelect>
              )}
              {everything && PERSON_FILTERS.map(({ param, kind, label, query }) => (
                <div key={param} className="w-[204px] max-sm:w-full">
                  <PersonFilter
                    kind={kind}
                    label={label}
                    value={people[query]}
                    onChange={(id) => filters.set(param, id ? String(id) : '')}
                  />
                </div>
              ))}
              {slaSelect}
              {ratingSelect}
              {everything && (
              <>
              <label className="grid gap-1 text-caption text-muted-foreground">
                Created from
                <Input
                  type="date"
                  className="w-[160px] max-sm:w-full"
                  value={createdFrom}
                  max={createdTo || undefined}
                  onChange={(event) => filters.set('from', event.target.value)}
                />
              </label>
              <label className="grid gap-1 text-caption text-muted-foreground">
                Created to
                <Input
                  type="date"
                  className="w-[160px] max-sm:w-full"
                  value={createdTo}
                  min={createdFrom || undefined}
                  onChange={(event) => filters.set('to', event.target.value)}
                />
              </label>
              </>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
              {everything && checkbox('No agent yet', noAgent, (checked) => filters.set('noAgent', checked ? 'true' : ''))}
              {staleBox}
              {includeAll}
              <Button variant="link" className="ml-auto h-auto" onClick={clearFilters}>
                Clear all
              </Button>
            </div>
    </>
  )
  const phoneCount = moreCount + (statuses.length ? 1 : 0) + (priorities.length ? 1 : 0) + (category ? 1 : 0)
  return (
    <RefreshSurface busy={refreshing || !!(workspace.loading && resource.items.length)}><div className="ticket-workspace grid gap-6">
      <PageHeader
        title={title}
        description={
          everything
            ? admin
              ? 'Every ticket in the service desk. Read-only.'
              : 'Every ticket in the service desk.'
            : unassigned
              ? 'New tickets without a team. Take one, or give it to a team.'
              : view === 'subtasks'
                ? manager
                  ? 'Your subtasks and those of your teams.'
                  : 'Your subtasks, and those in your teams that nobody has yet.'
                : myTeam
                  ? myTeams.length
                    ? `Tickets of ${myTeams.map((item) => item.name).join(', ')}.`
                    : 'Tickets of your teams.'
                  : 'Tickets you have, and tickets where you have a subtask.'
        }
        actions={
          canExport ? (
            <Button variant="secondary" onClick={() => setExporting(true)}>
              Export
            </Button>
          ) : (
            !views.plain && <SaveViewButton views={views} />
          )
        }
      />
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
      {unassigned && workspace.data && !myTeams.length && (
        <Notice>You aren’t in a team yet, so you can’t take tickets. You can still give them to a team.</Notice>
      )}
      <SavedViewPills views={views} allLabel={unassigned ? 'All unassigned' : myTeam ? 'All team tickets' : 'All my work'} onApply={applyView} />
      <TableCard>
        <h2 className="sr-only">{title}</h2>
        {selected.length > 0 ? (
          <BulkActionBar
            selected={selected}
            manager={manager}
            canChangeStatus={!unassigned}
            onClear={() => {
              setSelectedIds(new Set())
              setFailed(null)
            }}
            onApplied={(outcome) => {
              setSelectedIds(new Set(outcome.results.filter((result) => !result.ok).map((result) => result.id)))
              setFailed(outcome.failed ? outcome : null)
              tickets.reload()
            }}
          />
        ) : (
        <TableCardToolbar className="max-sm:px-4">
          <SearchInput
            wrapperClassName="sm:max-w-[220px]"
            aria-label="Search work tickets"
            value={query}
            maxLength={120}
            onChange={(event) => filters.set('search', event.target.value)}
            placeholder={ticketsView ? 'Search title or number' : 'Search by title'}
          />
          {phone && teamFilters}
          {phone ? (
            <Button variant="secondary" className={cn('min-h-10', phoneCount > 0 && 'border-primary')} onClick={() => setFiltersOpen(true)}>
              <ListFilter />
              Filters
              {phoneCount > 0 && <Badge tone="info">{phoneCount}</Badge>}
            </Button>
          ) : (
            <>
              {teamFilters}
              {mainFilters}
          {ticketsView ? (
            <Button
              variant="secondary"
              aria-expanded={moreOpen}
              aria-controls="more-ticket-filters"
              className={cn(moreCount > 0 && 'border-primary')}
              onClick={() => setMoreOpen((open) => !open)}
            >
              <ListFilter />
              More filters
              {moreCount > 0 && <Badge tone="info">{moreCount}</Badge>}
            </Button>
          ) : (
            includeAll
          )}
              {sortSelect}
            </>
          )}
        </TableCardToolbar>
        )}
        {failed && selected.length > 0 && (
          <div className="border-b border-border px-6 py-3 max-sm:px-4">
            <Notice
              tone="warning"
              role="alert"
              title={`${failed.failed} ticket${failed.failed === 1 ? ' was' : 's were'} not changed and stay${failed.failed === 1 ? 's' : ''} selected.`}
              items={failed.results.filter((result) => !result.ok).map((result) => `#${result.id}: ${result.message}`)}
            />
          </div>
        )}
        {ticketsView && !selected.length && !phone && (
          <div id="more-ticket-filters" hidden={!moreOpen} className="border-b border-border bg-surface-2 px-6 max-sm:px-4 py-4">
            {moreFilters}
          </div>
        )}
        {loading && !resource.items.length ? (
          <div className="p-6"><LoadingState /></div>
        ) : error && !resource.items.length ? (
          <div className="p-6"><ErrorState error={error} onRetry={reload} /></div>
        ) : view === 'subtasks' ? (
          tasks.items.length ? (
            <SubtaskTable subtasks={tasks.items} taking={takingSubtask} />
          ) : (
            <ListEmptyState
              title={query ? 'No matching subtasks' : 'No subtasks'}
              description={query ? 'Try a different search.' : 'Subtasks for you and your teams appear here.'}
            />
          )
        ) : visible.length ? (
          <>
          <TicketTable
            selection={selectable ? { selected: selectedIds, toggle, all: allSelected, toggleAll } : undefined}
            tickets={visible}
            categories={options.data?.categories}
            basePath={admin ? '/admin/tickets' : '/work/tickets'}
            origin={everything ? (admin ? 'admin' : 'all') : unassigned ? 'unassigned' : myTeam ? 'team' : 'mine'}
            queue={unassigned ? 'unassigned' : myTeam ? 'team' : undefined}
            teamNames={myTeams.length > 1}
            taking={(unassigned || myTeam) && myTeams.length ? taking : undefined}
            onAssign={setAssigning}
          />
          </>
        ) : everything ? (
          <ListEmptyState
            icon={SearchX}
            title="No tickets match these filters"
            description="Try removing a filter."
            action={
              <Button variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <ListEmptyState
            title={unfiltered ? (unassigned ? 'Nothing is waiting for a team' : myTeam && !myTeams.length ? 'You aren’t in a team yet' : 'No tickets here') : 'No matching tickets'}
            description={
              !unfiltered
                ? 'Try removing a filter.'
                : unassigned
                  ? 'New tickets that fit no team appear here.'
                  : myTeam
                    ? myTeams.length ? 'Tickets of your team appear here.' : 'An administrator can add you to one.'
                    : 'Tickets you take or get appear here.'
            }
            action={!unfiltered && <Button variant="secondary" onClick={clearFilters}>Clear filters</Button>}
          />
        )}
        <Pagination page={resource.page} pageSize={resource.pageSize} total={resource.total} busy={resource.refreshing} onPageChange={resource.setPage} label={view === 'subtasks' ? 'Subtask pages' : 'Ticket pages'} />
      </TableCard>
      {phone && filtersOpen && (
        <Modal title="Filters" onClose={() => setFiltersOpen(false)}>
          <div className="grid gap-3 [&_button[data-filter]]:w-full [&_button[data-filter]]:justify-between">
            {ticketsView ? (
              <>
                {sortSelect}
                {mainFilters}
                {moreFilters}
              </>
            ) : (
              includeAll
            )}
          </div>
          <div className="form-footer">
            <Button onClick={() => setFiltersOpen(false)}>Show results</Button>
          </div>
        </Modal>
      )}
      <TakeTicketDialog taking={taking} myTeams={myTeams} />
      {assigning && (
        <AssignmentDialog
          ticket={assigning}
          onClose={() => setAssigning(null)}
          onReload={() => {
            setAssigning(null)
            reload()
          }}
          onDone={() => {
            toast.success(`Ticket #${assigning.id} assigned`)
            setAssigning(null)
            reload()
          }}
        />
      )}
    </div></RefreshSurface>
  )
}
