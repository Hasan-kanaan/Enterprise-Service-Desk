import { RefreshSurface } from '@/components/RefreshSurface'
import { ActionMenu, ActionMenuItem } from '@/components/ActionMenu'
import { Avatar } from '@/components/Avatar'
import { EmptyState } from '@/components/patterns/EmptyState'
import { FilterTabs } from '@/components/patterns/FilterTabs'
import { PageHeader } from '@/components/patterns/PageHeader'
import { TableCard, TableCardHeader, TableCardToolbar } from '@/components/patterns/TableCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { SpecialtyLinks } from '@/components/SpecialtyLinks'
import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useNumberedList, usePageParam } from '@/hooks/useNumberedList'
import { pageSlice } from '@/lib/pagination'
import { Pagination } from '@/components/patterns/Pagination'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getOrganization } from '@/services/administration.service'
import { useNamePage } from '@/lib/page-label'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { FilterPopover } from '@/components/patterns/FilterPopover'
import { Notice } from '@/components/patterns/Notice'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowHeader } from '@/components/ui/table'
import type { Account, Reference, Team } from '@/types/administration'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import {
  OrganizationCreateForm,
  OrganizationMaintenanceForm,
  type MaintenanceAction,
  TeamActionForm,
  TeamCoverageForm,
  type TeamAction,
} from '@/components/OrganizationForms'
import type { Catalog } from '@/types/administration'
import { Archive, ArchiveRestore, ArrowLeft, Building2, Globe, Pencil, Plus, Stamp, UserMinus, Users } from 'lucide-react'
import { SearchInput } from '@/components/patterns/SearchInput'
import {
  DepartmentHeadDialog,
  type DepartmentWithHead,
} from '@/components/DepartmentHeadDialog'
const asOptions = (items: Reference[]) =>
  items.map((item) => ({ value: String(item.id), label: item.archivedAt ? `${item.name} (archived)` : item.name }))

const teamDone: Record<TeamAction['kind'], string> = {
  member: 'Added to the team',
  manager: 'Manager added',
  'remove-member': 'Removed from the team',
  'remove-manager': 'Manager removed',
}

export function OrganizationPage() {
  const { teamId } = useParams()
  const [params, setParams] = useSearchParams()
  const needsManager = params.get('needsManager') === 'true'
  const resource = useResource(getOrganization)
  // The breadcrumb shows the team's name, not "Team #1".
  useNamePage(
    `/admin/organization/teams/${teamId}`,
    teamId ? resource.data?.teams.find((item) => item.id === Number(teamId))?.name : undefined,
  )
  // The tab and its page live in the URL, so back and refresh keep them.
  const tabParam = params.get('tab')
  const tab: Catalog | 'teams' =
    tabParam === 'regions' || tabParam === 'departments' || tabParam === 'specialties'
      ? tabParam
      : 'teams'
  const setTab = (value: Catalog | 'teams') =>
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (value === 'teams') next.delete('tab')
      else next.set('tab', value)
      next.delete('page')
      return next
    })
  const { page, setPage } = usePageParam()
  const [creating, setCreating] = useState(false),
    [action, setAction] = useState<TeamAction | null>(null)
  const [maintenance, setMaintenance] = useState<MaintenanceAction | null>(null)
  const [headFor, setHeadFor] = useState<DepartmentWithHead | null>(null)
  const [coverage, setCoverage] = useState(false)
  const [memberSearch, setMemberSearch] = useState('')
  const [memberSpecialtyIds, setMemberSpecialtyIds] = useState<string[]>([])
  const [memberRegionIds, setMemberRegionIds] = useState<string[]>([])
  const [memberDepartmentIds, setMemberDepartmentIds] = useState<string[]>([])
  const search = useDebouncedValue(memberSearch)
  const memberFiltered = !!memberSearch.trim() || memberSpecialtyIds.length + memberRegionIds.length + memberDepartmentIds.length > 0
  const members = useNumberedList<Account>(
    teamId ? `/organization/teams/${teamId}/members` : null,
    {
      search: search || undefined,
      ...(memberSpecialtyIds.length
        ? { specialtyIds: memberSpecialtyIds.join(',') }
        : {}),
      ...(memberRegionIds.length
        ? { regionIds: memberRegionIds.join(',') }
        : {}),
      ...(memberDepartmentIds.length
        ? { departmentIds: memberDepartmentIds.join(',') }
        : {}),
    },
  )
  const reload = () => {
    setCoverage(false)
    members.reload()
    setMaintenance(null)
    setHeadFor(null)
    setCreating(false)
    setAction(null)
    resource.reload()
  }
  const done = (message = 'Team updated') => () => {
    toast.success(message)
    reload()
  }
  const singular = { teams: 'Team', regions: 'Region', departments: 'Department', specialties: 'Specialty' }
  if (resource.loading && !resource.data) return <LoadingState variant="page" label="Loading organization..." />
  if (resource.error || !resource.data)
    return (
      <ErrorState
        title="Organization"
        error={resource.error}
        resourceName="organization"
        onRetry={reload}
      />
    )
  const organization = resource.data
  const data = {
    ...organization,
    teams: needsManager
      ? organization.teams.filter(
          (team) => !team.archivedAt && team.managers.length === 0,
        )
      : resource.data.teams,
  }
  const team = teamId
    ? data.teams.find((item) => item.id === Number(teamId))
    : null
  // Archived records come last; otherwise the order is the server's.
  const ordered = [...data[tab]].sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt))
  const tabTitle = tab[0].toUpperCase() + tab.slice(1)
  const shown = pageSlice<(typeof data)[typeof tab][number]>(ordered as (typeof data)[typeof tab], page)
  if (teamId && !team)
    return (
      <TableCard>
        <EmptyState
          icon={Building2}
          title="Team not found"
          titleAs="h1"
          description="It may have been removed."
          action={<Button asChild variant="secondary"><Link to="/admin/organization">Back to organization</Link></Button>}
        />
      </TableCard>
    )
  return (
    <RefreshSurface busy={!!(resource.loading && resource.data)}><div className="ticket-workspace grid gap-6">
      {team && (
        <Link className="inline-flex w-fit items-center gap-1.5 text-label text-muted-foreground no-underline hover:text-foreground" to="/admin/organization">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Organization
        </Link>
      )}
      <PageHeader
        title={team ? team.name : 'Organization'}
        description={
          team ? (
            <span className="flex flex-wrap items-center gap-2">
              <Badge tone={team.archivedAt ? 'neutral' : 'success'}>{team.archivedAt ? 'Archived' : 'Active'}</Badge>
              {team.scope === 'GLOBAL' ? 'Global · All regions' : `Regional · ${team.region?.name ?? 'Name unavailable'}`}
            </span>
          ) : (
            'Teams, regions, departments and specialties.'
          )
        }
        actions={team && <Button variant="secondary" onClick={() => setCoverage(true)}>Change coverage</Button>}
      />
      {needsManager && (
        <Notice
          tone="warning"
          role="status"
          title={
            data.teams.length
              ? `${data.teams.length} ${data.teams.length === 1 ? 'team' : 'teams'} without a manager`
              : 'Every team has a manager'
          }
          action={<Button variant="secondary" size="sm" onClick={() => setParams({})}>Show all teams</Button>}
        >
          {data.teams.length ? 'Only these teams are shown.' : null}
        </Notice>
      )}
      {team ? (
        <>
          {team.archivedAt && (
            <Notice
              title="This team is archived"
              action={
                <Button variant="secondary" size="sm" onClick={() => setMaintenance({ catalog: 'teams', record: team, kind: 'reactivate' })}>
                  Reactivate
                </Button>
              }
            >
              You can’t add people or specialties until it’s active again.
            </Notice>
          )}
          <ManagersCard
            team={team}
            onAdd={() => setAction({ kind: 'manager' })}
            onRemove={({ id, displayName }) => setAction({ kind: 'remove-manager', userId: id, displayName })}
          />
          <SpecialtyLinks
            kind="teams"
            id={team.id}
            name={team.name}
            canAdd={!team.archivedAt}
            existing={team.specialties.map((link) => link.specialty)}
            choices={data.specialties}
            onReload={reload}
          />
          <TableCard role="region" aria-labelledby="team-members">
            <TableCardHeader
              title="Members"
              count={memberFiltered || !members.total ? undefined : members.total}
              titleId="team-members"
              actions={
                <Button variant="secondary" disabled={!!team.archivedAt} onClick={() => setAction({ kind: 'member' })}>
                  <Plus aria-hidden="true" />
                  Add members
                </Button>
              }
            />
            <TableCardToolbar className="team-member-toolbar gap-2">
              <SearchInput
                wrapperClassName="team-member-search w-full sm:w-[280px]"
                aria-label="Search team members"
                maxLength={120}
                value={memberSearch}
                onChange={(event) => {
                  setMemberSearch(event.target.value)
                  members.setPage(1)
                }}
                placeholder="Search by name or email"
              />
              <FilterPopover label="Member specialties" title="Specialty" allLabel="Specialty" selected={memberSpecialtyIds} onChange={(value) => { setMemberSpecialtyIds(value); members.setPage(1) }} options={asOptions(data.specialties)} />
              <FilterPopover label="Member regions" title="Region" allLabel="Region" selected={memberRegionIds} onChange={(value) => { setMemberRegionIds(value); members.setPage(1) }} options={asOptions(data.regions)} />
              <FilterPopover label="Member departments" title="Department" allLabel="Department" selected={memberDepartmentIds} onChange={(value) => { setMemberDepartmentIds(value); members.setPage(1) }} options={asOptions(data.departments)} />
            </TableCardToolbar>
            {members.loading && !members.items.length ? (
              <LoadingState label="Loading team members..." />
            ) : members.error && !members.items.length ? (
              <ErrorState error={members.error} onRetry={members.reload} />
            ) : members.items.length ? (
              <Table label={`${team.name} members`} className="team-members-table phone-rows max-sm:[--phone-row-end:56px] max-sm:[--phone-row-lead:38px] max-sm:[--phone-row-start:54px] sm:min-w-[820px]">
                <TableHeader>
                  <tr>
                    <TableHead scope="col">Member</TableHead>
                    <TableHead scope="col">Email</TableHead>
                    <TableHead scope="col">Specialties</TableHead>
                    <TableHead scope="col">Region</TableHead>
                    <TableHead scope="col">Department</TableHead>
                    <TableHead scope="col" className="w-[72px]"><span className="sr-only">Actions</span></TableHead>
                  </tr>
                </TableHeader>
                <TableBody>
                  {members.items.map((member) => {
                    return (
                      <TableRow className="admin-row table-row" key={member.id}>
                        <TableRowHeader>
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Avatar displayName={member.displayName} size={28} />
                            <span className="grid min-w-0 [overflow-wrap:anywhere]">
                              <span className="flex flex-wrap items-center gap-2 font-medium">
                                {member.displayName}
                                {member.status !== 'ACTIVE' && <Badge>Inactive</Badge>}
                              </span>
                            </span>
                          </span>
                        </TableRowHeader>
                        <TableCell data-cell="line" className="text-muted-foreground [overflow-wrap:anywhere]">{member.email}</TableCell>
                        <TableCell data-cell="line">
                          {member.specialties?.length
                            ? member.specialties
                                .map(({ specialty }) => (specialty.archivedAt ? `${specialty.name} (archived)` : specialty.name))
                                .join(', ')
                            : <Dash />}
                        </TableCell>
                        <TableCell data-cell={member.department ? 'dot' : undefined}>{member.region?.name ?? <Dash />}</TableCell>
                        <TableCell>{member.department?.name ?? <Dash />}</TableCell>
                        <TableCell data-cell="menu" className="text-right">
                          <ActionMenu label={`More options for ${member.displayName}`} heading={member.displayName}>
                            <ActionMenuItem
                              icon={<UserMinus />}
                              destructive
                              onClick={() => setAction({ kind: 'remove-member', displayName: member.displayName, userId: member.id })}
                            >
                              Remove from team
                            </ActionMenuItem>
                          </ActionMenu>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            ) : memberFiltered ? (
              <EmptyState
                icon={Users}
                titleAs="h3"
                title="No members match"
                description="Try removing a filter."
                action={
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setMemberSearch('')
                      setMemberSpecialtyIds([])
                      setMemberRegionIds([])
                      setMemberDepartmentIds([])
                      members.setPage(1)
                    }}
                  >
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState icon={Users} titleAs="h3" title="No members yet" description="Add agents who work for this team." />
            )}
            <Pagination page={members.page} pageSize={members.pageSize} total={members.total} busy={members.refreshing} onPageChange={members.setPage} label="Member pages" />
          </TableCard>
          {coverage && (
            <TeamCoverageForm
              key={team.id}
              team={team}
              regions={data.regions}
              onClose={() => setCoverage(false)}
              onReload={reload}
              onDone={done('Team coverage changed')}
            />
          )}
          {action && (
            <TeamActionForm
              key={`${team.id}-${action.kind}`}
              team={team}
              action={action}
              onClose={() => setAction(null)}
              onReload={reload}
              onDone={done(teamDone[action.kind])}
            />
          )}
        </>
      ) : (
        <>
          <FilterTabs
            label="Organization catalogs"
            className="px-0 max-sm:px-0"
            value={tab}
            options={[['teams', 'Teams'], ['regions', 'Regions'], ['departments', 'Departments'], ['specialties', 'Specialties']] as const}
            onChange={setTab}
          />
          <TableCard>
            <TableCardHeader
              title={tabTitle}
              count={data[tab].length}
              actions={
                <Button onClick={() => setCreating(true)}>
                  Create {tab === 'teams' ? 'team' : tab === 'specialties' ? 'specialty' : tab.slice(0, -1)}
                </Button>
              }
            />
            {shown.total ? (
              <div className="relative max-w-full overflow-x-auto" role="region" aria-label={tabTitle} tabIndex={0}>
                <table className="phone-rows w-full border-collapse text-small max-sm:[--phone-row-end:56px] sm:min-w-[640px]">
                  <thead className="bg-surface-2">
                    <tr>
                      <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-left text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase">{singular[tab]}</th>
                      {tab === 'teams' && (
                        <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-left text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase">Managers</th>
                      )}
                      {tab === 'departments' && <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-left text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase">Head</th>}
                      <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-left text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase">Status</th>
                      <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-left text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase w-[72px]"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.items.map((item) => {
                      const archived = !!item.archivedAt
                      const teamItem = 'scope' in item ? item : null
                      const needs = !!teamItem && !archived && !teamItem.managers.length
                      return (
                        <tr
                          key={item.id}
                          className={cn(
                            'admin-row relative table-row border-t-0 border-b border-border last:border-b-0 hover:bg-surface-2',
                            teamItem ? 'team-row cursor-pointer has-[.team-row-link:focus-visible]:outline-2 has-[.team-row-link:focus-visible]:-outline-offset-2 has-[.team-row-link:focus-visible]:outline-ring' : 'catalog-row',
                            needs && 'needs-manager shadow-[inset_3px_0_0_var(--color-warning)]',
                            archived && 'text-muted-foreground',
                          )}
                        >
                          <th scope="row" className="px-4 py-3 align-middle first:pl-6 last:pr-6 text-left font-normal">
                            {teamItem ? (
                              <div className="grid gap-0.5">
                                <Link
                                  className={cn(
                                    "team-row-link font-semibold no-underline outline-none after:absolute after:inset-0 after:content-['']",
                                    archived ? 'text-muted-foreground' : 'text-foreground',
                                  )}
                                  to={`/admin/organization/teams/${item.id}`}
                                >
                                  {item.name}
                                </Link>
                                <span className="inline-flex items-center gap-1.5 text-caption text-muted-foreground">
                                  <Globe className="size-3.5" aria-hidden="true" />
                                  {teamItem.scope === 'GLOBAL' ? 'All regions' : (teamItem.region?.name ?? 'Region unavailable')}
                                </span>
                              </div>
                            ) : (
                              <span className={cn(!archived && 'font-medium text-foreground')}>{item.name}</span>
                            )}
                          </th>
                          {teamItem && (
                            <td data-cell="line" data-label={teamItem.managers.length ? 'Managers' : undefined} className="px-4 py-3 align-middle first:pl-6 last:pr-6">
                              {teamItem.managers.length ? (
                                <TeamManagers team={teamItem} />
                              ) : needs ? (
                                <span className="text-warning">No manager</span>
                              ) : (
                                <Dash />
                              )}
                            </td>
                          )}
                          {tab === 'departments' && (
                            <td data-cell="line" data-label="Head" className="px-4 py-3 align-middle first:pl-6 last:pr-6">
                              {(item as DepartmentWithHead).head ? <Person name={(item as DepartmentWithHead).head!.displayName} /> : <Dash />}
                            </td>
                          )}
                          <td className="px-4 py-3 align-middle first:pl-6 last:pr-6">
                            <Badge tone={archived ? 'neutral' : 'success'}>{archived ? 'Archived' : 'Active'}</Badge>
                          </td>
                          <td data-cell="menu" className="relative z-1 px-4 py-3 text-right align-middle first:pl-6 last:pr-6">
                            <ActionMenu label={`More options for ${item.name}`} heading={item.name}>
                              {tab === 'departments' && (
                                <ActionMenuItem icon={<Stamp />} title={`Head of ${item.name}`} onClick={() => setHeadFor(item as DepartmentWithHead)}>
                                  Department head
                                </ActionMenuItem>
                              )}
                              <ActionMenuItem
                                icon={<Pencil />}
                                title={`Edit ${item.name}`}
                                onClick={() => setMaintenance({ catalog: tab, record: item, kind: 'rename' })}
                              >
                                Rename
                              </ActionMenuItem>
                              <ActionMenuItem
                                icon={archived ? <ArchiveRestore /> : <Archive />}
                                title={`${archived ? 'Reactivate' : 'Archive'} ${item.name}`}
                                onClick={() => setMaintenance({ catalog: tab, record: item, kind: archived ? 'reactivate' : 'archive' })}
                              >
                                {archived ? 'Reactivate' : 'Archive'}
                              </ActionMenuItem>
                            </ActionMenu>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                icon={Building2}
                title={`No ${tab} yet`}
                description={`Create ${tab === 'teams' ? 'a team' : tab === 'specialties' ? 'a specialty' : `a ${tab.slice(0, -1)}`} to get started.`}
              />
            )}
            <Pagination
              page={shown.page}
              pageSize={shown.pageSize}
              total={shown.total}
              onPageChange={setPage}
              label={`${tabTitle} pages`}
            />
          </TableCard>

          {creating && (
            <OrganizationCreateForm
              kind={tab}
              regions={data.regions}
              onClose={() => setCreating(false)}
              onReload={reload}
              onDone={done(`${singular[tab]} created`)}
            />
          )}
        </>
      )}
      {headFor && (
        <DepartmentHeadDialog
          key={headFor.id}
          department={headFor}
          onClose={() => setHeadFor(null)}
          onReload={reload}
          onDone={() => {
            toast.success('Department head saved')
            reload()
          }}
        />
      )}
      {maintenance && (
        <OrganizationMaintenanceForm
          key={`${maintenance.catalog}-${maintenance.record.id}-${maintenance.kind}`}
          action={maintenance}
          onClose={() => setMaintenance(null)}
          onReload={reload}
          onDone={done(
            `${singular[maintenance.catalog]} ${
              maintenance.kind === 'rename' ? 'renamed' : maintenance.kind === 'archive' ? 'archived' : 'reactivated'
            }`,
          )}
        />
      )}
    </div></RefreshSurface>
  )
}

function Person({ name }: { name: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar displayName={name} size={24} />
      <span className="[overflow-wrap:anywhere] text-foreground">{name}</span>
    </span>
  )
}

function Dash() {
  return (
    <>
      <span className="empty-cell text-subtle-foreground" aria-hidden="true">—</span>
      <span className="sr-only">None</span>
    </>
  )
}

function TeamManagers({ team }: { team: Team }) {
  const names = team.managers.map(({ manager }) => manager.displayName)
  if (names.length === 1) return <Person name={names[0]} />
  return (
    <>
      <Link
        to={`/admin/organization/teams/${team.id}`}
        tabIndex={-1}
        aria-hidden="true"
        title={names.join(', ')}
        className="team-managers relative z-1 inline-flex max-w-full items-center gap-2 text-foreground no-underline"
      >
        <Person name={names[0]} />
        <Badge>+{names.length - 1}</Badge>
      </Link>
      <span className="sr-only">{names.join(', ')}</span>
    </>
  )
}

function ManagersCard({
  team,
  onAdd,
  onRemove,
}: {
  team: Team
  onAdd: () => void
  onRemove: (manager: Team['managers'][number]['manager']) => void
}) {
  return (
    <TableCard role="region" aria-labelledby="team-managers">
      <TableCardHeader
        title="Managers"
        titleId="team-managers"
        count={team.managers.length || undefined}
        actions={
          <Button variant="secondary" className="max-sm:min-h-11" disabled={!!team.archivedAt} onClick={onAdd}>
            <Plus aria-hidden="true" />
            Add manager
          </Button>
        }
      />
      {team.managers.length ? (
        <ul className="team-managers-list m-0 list-none divide-y divide-border p-0">
          {team.managers.map(({ manager }) => (
            <li key={manager.id} className="flex min-h-14 items-center gap-2.5 px-6 py-1.5 max-sm:px-4">
              <Avatar displayName={manager.displayName} size={28} />
              <span className="min-w-0 flex-1 text-small font-medium [overflow-wrap:anywhere]">{manager.displayName}</span>
              <Button variant="secondary" size="sm" className="max-sm:min-h-11" onClick={() => onRemove(manager)}>
                Remove<span className="sr-only"> {manager.displayName} as manager</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : team.archivedAt ? (
        <p className="m-0 px-6 py-4 text-small max-sm:px-4"><Dash /></p>
      ) : (
        <p className="m-0 px-6 py-4 text-small text-warning max-sm:px-4">
          No manager yet. Any manager can set priorities and decline tickets of this team.
        </p>
      )}
    </TableCard>
  )
}
