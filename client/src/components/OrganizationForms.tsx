import { useState } from 'react'
import { OrganizationPeoplePicker } from './OrganizationPeoplePicker'
import { AdminDialog } from './AdminDialog'
import { ConfirmText } from './patterns/ConfirmText'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import { requiresAdministrationReload } from './admin-conflict'
import type { Catalog, Reference, Team } from '@/types/administration'
import {
  createReference,
  changeTeamCoverage,
  maintainOrganization,
  createTeam,
  addMember,
  removeMember,
  addTeamManager,
  removeTeamManager,
} from '@/services/administration.service'
type Callbacks = {
  onClose: () => void
  onDone: () => void
  onReload: () => void
}
const NOUNS: Record<Catalog | 'teams', string> = {
  teams: 'team',
  regions: 'region',
  departments: 'department',
  specialties: 'specialty',
}

function CoverageFields({
  scope,
  onScope,
  region,
  onRegion,
  regions,
}: {
  scope: '' | Team['scope']
  onScope: (scope: '' | Team['scope']) => void
  region: number | null
  onRegion: (id: number | null) => void
  regions: Reference[]
}) {
  return (
    <>
      <label className="field">
        Coverage
        <select aria-label="Team coverage" required value={scope} onChange={(event) => onScope(event.target.value as typeof scope)}>
          {!scope && <option value="">Choose the coverage</option>}
          <option value="REGION">Regional</option>
          <option value="GLOBAL">Global, all regions</option>
        </select>
      </label>
      {scope === 'REGION' && (
        <label className="field">
          Region
          <select aria-label="Team region" required value={region ?? ''} onChange={(event) => onRegion(Number(event.target.value) || null)}>
            <option value="">Choose a region</option>
            {regions.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}

export function OrganizationCreateForm({
  kind,
  regions,
  ...callbacks
}: { kind: Catalog | 'teams'; regions: Reference[] } & Callbacks) {
  const [name, setName] = useState('')
  const [scope, setScope] = useState<'' | Team['scope']>('')
  const [region, setRegion] = useState<number | null>(null)
  const team = kind === 'teams'
  const missing = !name.trim()
    ? 'Enter a name.'
    : team && !scope
      ? 'Choose the coverage.'
      : team && scope === 'REGION' && region === null
        ? 'Choose a region.'
        : ''
  return (
    <AdminDialog
      title={`Create ${NOUNS[kind]}`}
      submitLabel={`Create ${NOUNS[kind]}`}
      busyLabel="Creating…"
      {...callbacks}
      valid={!missing}
      missing={missing}
      submit={() =>
        team
          ? createTeam(name.trim(), scope as Team['scope'], scope === 'GLOBAL' ? null : region)
          : createReference(kind, name.trim())
      }
    >
      <NameField value={name} onChange={setName} maxLength={team ? 150 : 100} />
      {team && (
        <CoverageFields
          scope={scope}
          onScope={setScope}
          region={region}
          onRegion={setRegion}
          regions={regions.filter((item) => !item.archivedAt)}
        />
      )}
    </AdminDialog>
  )
}

function NameField({ value, onChange, maxLength }: { value: string; onChange: (value: string) => void; maxLength: number }) {
  return (
    <label className="field">
      Name
      <input
        aria-label="Organization name"
        required
        maxLength={maxLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

export function TeamCoverageForm({
  team,
  regions,
  ...callbacks
}: { team: Team; regions: Reference[] } & Callbacks) {
  const activeRegions = regions.filter((region) => !region.archivedAt)
  const [scope, setScope] = useState<'' | Team['scope']>(team.scope)
  const [regionId, setRegionId] = useState<number | null>(
    activeRegions.some((region) => region.id === team.regionId) ? team.regionId : null,
  )
  return (
    <AdminDialog
      title="Change coverage"
      description={team.name}
      submitLabel="Change coverage"
      {...callbacks}
      valid={scope === 'GLOBAL' || activeRegions.some((region) => region.id === regionId)}
      missing="Choose a region."
      submit={() => changeTeamCoverage(team.id, scope as Team['scope'], regionId)}
    >
      <CoverageFields
        scope={scope}
        onScope={(next) => {
          setScope(next)
          if (next === 'GLOBAL') setRegionId(null)
        }}
        region={regionId}
        onRegion={setRegionId}
        regions={activeRegions}
      />
      <p className="m-0 text-caption text-muted-foreground">
        {scope === 'GLOBAL'
          ? 'Gets new tickets when no regional team fits.'
          : 'Gets new tickets of this region first.'}{' '}
        Tickets it already has stay with it.
      </p>
    </AdminDialog>
  )
}

export type TeamAction = {
  kind: 'member' | 'manager' | 'remove-member' | 'remove-manager'
  userId?: number
  displayName?: string
}

async function addMembers(teamId: number, ids: number[]) {
  const results = await Promise.allSettled(ids.map((id) => addMember(teamId, id)))
  const failures = results.filter((result) => result.status === 'rejected')
  if (!failures.length) return
  const stale = failures.find((result) =>
    requiresAdministrationReload(getApiStatus(result.reason), getApiErrorMessage(result.reason, '')),
  )
  if (stale) throw stale.reason
  throw new Error(`${results.length - failures.length} added; ${failures.length} could not be added. Reload the team and try again.`)
}

export function TeamActionForm({
  team,
  action,
  ...callbacks
}: {
  team: Team
  action: TeamAction
} & Callbacks) {
  const [person, setPerson] = useState<number | number[] | null>(action.kind === 'member' ? [] : null)
  if (action.kind === 'remove-member')
    return (
      <AdminDialog
        size="confirm"
        title={`Remove ${action.displayName ?? 'this person'} from the team?`}
        submitLabel="Remove from team"
        busyLabel="Removing…"
        destructive
        {...callbacks}
        submit={() => removeMember(team.id, action.userId!)}
      >
        <ConfirmText>Their open tickets in this team go back to New, and their subtasks lose their agent. Everything stays with the team.</ConfirmText>
      </AdminDialog>
    )
  if (action.kind === 'remove-manager') {
    const last = team.managers.every(({ manager }) => manager.id === action.userId)
    return (
      <AdminDialog
        size="confirm"
        title={`Remove ${action.displayName ?? 'this person'} as manager of ${team.name}?`}
        submitLabel="Remove manager"
        busyLabel="Removing…"
        destructive
        {...callbacks}
        submit={() => removeTeamManager(team.id, action.userId!)}
      >
        <ConfirmText>
          Open tickets they work on in this team go back to New, and their subtasks lose their agent. Everything stays with the team.
          {last && ' The team then has no manager.'}
        </ConfirmText>
      </AdminDialog>
    )
  }
  if (action.kind === 'member') {
    const ids = Array.isArray(person) ? person : []
    return (
      <AdminDialog
        size="large"
        title="Add team members"
        description={`${team.name} · ${team.scope === 'GLOBAL' ? 'Global' : team.region?.name ?? 'Region unavailable'}`}
        submitLabel={ids.length > 1 ? `Add ${ids.length} members` : 'Add member'}
        busyLabel="Adding…"
        {...callbacks}
        valid={ids.length > 0}
        missing="Choose at least one agent."
        note={`${ids.length} selected`}
        submit={() => addMembers(team.id, ids)}
      >
        <OrganizationPeoplePicker teamId={team.id} purpose="member" value={person} onChange={setPerson} />
      </AdminDialog>
    )
  }
  return (
    <AdminDialog
      title="Add manager"
      description={team.name}
      submitLabel="Add manager"
      busyLabel="Adding…"
      {...callbacks}
      valid={typeof person === 'number'}
      missing="Choose one person."
      submit={() => addTeamManager(team.id, person as number)}
    >
      <OrganizationPeoplePicker teamId={team.id} purpose="manager" value={person} onChange={setPerson} />
      <p className="m-0 pb-4 text-caption text-muted-foreground">
        Managers are told about the team’s new and late tickets. They can set priorities and decline.
      </p>
    </AdminDialog>
  )
}

export type MaintenanceAction = {
  catalog: Catalog | 'teams'
  record: Reference & { _count?: { users: number } }
  kind: 'rename' | 'archive' | 'reactivate'
}

function archiveText({ catalog, record }: MaintenanceAction) {
  if (catalog === 'teams')
    return 'Nobody can pick it any more, and it loses its managers. Its open tickets go to the Unassigned list. History stays.'
  const people = catalog === 'departments' ? record._count?.users ?? 0 : 0
  if (people)
    return `Nobody can pick it any more. ${people} active ${people === 1 ? 'person keeps' : 'people keep'} it as their department, marked archived.`
  return 'Nobody can pick it any more. History stays.'
}

export function OrganizationMaintenanceForm({
  action,
  ...callbacks
}: { action: MaintenanceAction } & Callbacks) {
  const [name, setName] = useState(action.record.name)
  const noun = NOUNS[action.catalog]
  const submit = () => maintainOrganization(action.catalog, action.record.id, action.kind, name.trim())
  if (action.kind === 'rename')
    return (
      <AdminDialog
        title={`Rename ${noun}`}
        description={action.record.name}
        submitLabel="Save"
        {...callbacks}
        valid={!!name.trim() && name.trim() !== action.record.name}
        missing={name.trim() ? 'No changes yet.' : 'Enter a name.'}
        submit={submit}
      >
        <NameField value={name} onChange={setName} maxLength={action.catalog === 'teams' ? 150 : 100} />
      </AdminDialog>
    )
  const archive = action.kind === 'archive'
  return (
    <AdminDialog
      size="confirm"
      title={`${archive ? 'Archive' : 'Reactivate'} ${action.record.name}?`}
      submitLabel={archive ? `Archive ${noun}` : 'Reactivate'}
      busyLabel={archive ? 'Archiving…' : 'Reactivating…'}
      {...callbacks}
      submit={submit}
    >
      <ConfirmText>
        {archive
          ? archiveText(action)
          : action.catalog === 'teams'
            ? 'It can be picked again. Its earlier managers and tickets don’t come back.'
            : 'It can be picked again.'}
      </ConfirmText>
    </AdminDialog>
  )
}
