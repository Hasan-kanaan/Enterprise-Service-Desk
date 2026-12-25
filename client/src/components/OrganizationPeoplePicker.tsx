import { useId, useState } from 'react'
import { Users } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useDebouncedValue, usePagedList } from '@/hooks/usePagedList'
import { useResource } from '@/hooks/useResource'
import api from '@/services/api'
import type { Reference } from '@/types/administration'
import type { Person } from '@/types/tickets'
import { ListContinuation } from './ListContinuation'
import { EmptyState } from './patterns/EmptyState'
import { FilterPopover } from './patterns/FilterPopover'
import { PersonLine } from './patterns/PersonSearch'
import { SearchInput } from './patterns/SearchInput'
import { ErrorState } from './TicketUI'

const GROUPS = {
  member: { label: 'Eligible agents', empty: 'No agents left to add' },
  manager: { label: 'Eligible managers', empty: 'No other managers to add' },
}

const asOptions = (items: Reference[]) => items.map((item) => ({ value: String(item.id), label: item.name }))

export function OrganizationPeoplePicker({ teamId, purpose, value, onChange }: {
  teamId: number
  purpose: 'member' | 'manager'
  value: number | number[] | null
  onChange: (id: number | number[]) => void
}) {
  const [text, setText] = useState('')
  const [specialtyIds, setSpecialtyIds] = useState<string[]>([])
  const [regionIds, setRegionIds] = useState<string[]>([])
  const [departmentIds, setDepartmentIds] = useState<string[]>([])
  const search = useDebouncedValue(text)
  const name = useId()
  const filters = useResource(loadPeopleFilters)
  const many = purpose === 'member'
  const people = usePagedList<Person>(`/organization/teams/${teamId}/people`, {
    purpose,
    search,
    limit: 20,
    ...(many && specialtyIds.length ? { specialtyIds: specialtyIds.join(',') } : {}),
    ...(many && regionIds.length ? { regionIds: regionIds.join(',') } : {}),
    ...(many && departmentIds.length ? { departmentIds: departmentIds.join(',') } : {}),
  })
  const selected = Array.isArray(value) ? value : value === null ? [] : [value]
  const filtered = !!search.trim() || (many && !!(specialtyIds.length + regionIds.length + departmentIds.length))
  const { label, empty } = GROUPS[purpose]
  return (
    <fieldset className="people-picker">
      <legend className="sr-only">{label}</legend>
      <div className="flex flex-wrap items-center gap-2 pb-4">
        <SearchInput
          wrapperClassName="min-w-52 flex-1"
          aria-label={`Search ${label.toLowerCase()}`}
          maxLength={120}
          value={text}
          placeholder="Search by name"
          onChange={(event) => setText(event.target.value)}
        />
        {many && filters.data && (
          <>
            <FilterPopover label="Specialty" title="Specialty" allLabel="Specialty" selected={specialtyIds} onChange={setSpecialtyIds} options={asOptions(filters.data.specialties)} />
            <FilterPopover label="Home region" title="Region" allLabel="Region" selected={regionIds} onChange={setRegionIds} options={asOptions(filters.data.regions)} />
            <FilterPopover label="Department" title="Department" allLabel="Department" selected={departmentIds} onChange={setDepartmentIds} options={asOptions(filters.data.departments)} />
          </>
        )}
      </div>
      <div className="-mx-6 max-sm:-mx-5 min-h-[236px] border-t border-border">
        {people.loading && <p className="m-0 px-6 max-sm:px-5 py-4 text-small text-muted-foreground" role="status">Loading…</p>}
        {!!people.error && !people.items.length && <div className="px-6 max-sm:px-5 pt-4"><ErrorState error={people.error} onRetry={people.retry} /></div>}
        {!people.loading && !people.error && !people.items.length && (
          <div role="status">
            <EmptyState
              titleAs="p"
              icon={Users}
              title={filtered ? 'No one matches' : empty}
              description={filtered ? 'Try another name or filter.' : undefined}
            />
          </div>
        )}
        {people.items.map((person) => (
          <label
            key={person.id}
            className="people-result flex min-h-14 cursor-pointer items-center gap-3 border-b border-border px-6 max-sm:px-5 py-2 max-sm:flex-wrap max-sm:gap-y-1.5 max-sm:py-3 focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-ring hover:bg-surface-2 has-checked:bg-surface-2"
          >
            <input
              type={many ? 'checkbox' : 'radio'}
              className="size-4 shrink-0 accent-primary"
              name={name}
              value={person.id}
              checked={selected.includes(person.id)}
              onChange={() =>
                onChange(
                  !many
                    ? person.id
                    : selected.includes(person.id)
                      ? selected.filter((id) => id !== person.id)
                      : [...selected, person.id],
                )
              }
            />
            <PersonLine person={{ id: person.id, displayName: person.displayName, detail: [person.department?.name, person.region?.name].filter(Boolean).join(' · ') || 'No department' }}>
              {purpose !== 'manager' && !!person.specialties?.length && (
                <span className="flex flex-wrap justify-end gap-1.5 max-sm:basis-full max-sm:justify-start max-sm:pl-[68px]">
                  {person.specialties.map(({ specialty }) => <Badge key={specialty.id}>{specialty.name}</Badge>)}
                </span>
              )}
            </PersonLine>
          </label>
        ))}
        {!!people.items.length && <ListContinuation resource={people} />}
        {!people.loading && people.pendingActivation > 0 && (
          <p className="m-0 px-6 max-sm:px-5 py-3 text-caption text-muted-foreground" role="status">
            {people.pendingActivation === 1 ? '1 more person hasn’t' : `${people.pendingActivation} more people haven’t`} activated their account yet, so they can’t be chosen.
          </p>
        )}
      </div>
    </fieldset>
  )
}

async function loadPeopleFilters(signal: AbortSignal) {
  const [specialties, regions, departments] = await Promise.all([
    api.get<Reference[]>('/organization/specialties', { signal }),
    api.get<Reference[]>('/organization/regions', { signal }),
    api.get<Reference[]>('/organization/departments', { signal }),
  ])
  return {
    specialties: specialties.data.filter((item) => !item.archivedAt),
    regions: regions.data.filter((item) => !item.archivedAt),
    departments: departments.data.filter((item) => !item.archivedAt),
  }
}
