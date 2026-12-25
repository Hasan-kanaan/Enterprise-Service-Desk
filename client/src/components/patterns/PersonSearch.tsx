import { useCallback, useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Avatar } from '@/components/Avatar'
import { Button } from '@/components/ui/button'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { useResource } from '@/hooks/useResource'
import { SearchInput } from './SearchInput'
import { cn } from '@/lib/utils'

export type FoundPerson = { id: number; displayName: string; detail?: string | null; department?: string | null; region?: string | null }

const MIN_LETTERS = 2

function shownName(person: FoundPerson, all: FoundPerson[]) {
  return all.some((other) => other.id !== person.id && other.displayName === person.displayName)
    ? `${person.displayName} · #${person.id}`
    : person.displayName
}

export function PersonSearch({
  label,
  placeholder = 'Search by name',
  find,
  onPick,
  exclude = [],
  autoFocus = false,
  emptyText,
  className,
}: {
  label: string
  emptyText?: string
  placeholder?: string
  find: (search: string, signal: AbortSignal) => Promise<FoundPerson[]>
  onPick: (person: FoundPerson) => void
  exclude?: number[]
  autoFocus?: boolean
  className?: string
}) {
  const listId = useId()
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const search = useDebouncedValue(text).trim()
  const ready = search.length >= MIN_LETTERS
  const results = useResource(
    useCallback((signal: AbortSignal) => (ready ? find(search, signal) : Promise.resolve([])), [find, ready, search]),
  )
  const people = (results.data ?? []).filter((person) => !exclude.includes(person.id))
  const waiting = results.loading || text.trim() !== search
  const open = text.trim().length >= MIN_LETTERS
  const current = people[Math.min(active, people.length - 1)]
  const pick = (person: FoundPerson) => {
    setText('')
    onPick(person)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!open) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (people.length) setActive((active + (event.key === 'ArrowDown' ? 1 : people.length - 1)) % people.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (current && !waiting) pick(current)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setText('')
    }
  }
  return (
    <div data-slot="person-search" className={cn('grid gap-1.5', className)}>
      <SearchInput
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && current ? `${listId}-${current.id}` : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        maxLength={120}
        value={text}
        placeholder={placeholder}
        onKeyDown={onKeyDown}
        onChange={(event) => {
          setText(event.target.value)
          setActive(0)
        }}
      />
      {open && (
        <div className="max-h-60 overflow-y-auto rounded-lg border border-input bg-popover p-1">
          {waiting ? (
            <p role="status" className="m-0 px-2.5 py-2 text-small text-muted-foreground">Searching…</p>
          ) : results.error ? (
            <div role="alert" className="flex items-center justify-between gap-3 px-2.5 py-2 text-small">
              Could not search people.
              <Button type="button" variant="link" onClick={results.reload}>Try again</Button>
            </div>
          ) : people.length ? (
            <ul id={listId} role="listbox" aria-label={label} className="m-0 grid list-none gap-0.5 p-0">
              {people.map((person) => (
                <li
                  key={person.id}
                  id={`${listId}-${person.id}`}
                  role="option"
                  aria-selected={person === current}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(person)}
                  className={cn('flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 hover:bg-surface-3', person === current && 'bg-surface-3')}
                >
                  <PersonLine person={{ ...person, displayName: shownName(person, people) }} />
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className="m-0 px-2.5 py-2 text-small text-muted-foreground">{emptyText ?? `No one matches “${search}”.`}</p>
          )}
        </div>
      )}
    </div>
  )
}

export function PersonLine({ person, children }: { person: FoundPerson; children?: ReactNode }) {
  const detail = person.detail ?? [person.department, person.region].filter(Boolean).join(' · ')
  return (
    <>
      <Avatar displayName={person.displayName} size={28} />
      <span className="grid min-w-0 flex-1 text-small [overflow-wrap:anywhere]">
        <span className="font-medium text-foreground">{person.displayName}</span>
        {detail && <span className="text-caption text-muted-foreground">{detail}</span>}
      </span>
      {children}
    </>
  )
}

export function PickedPerson({ person, removeLabel, onRemove }: { person: FoundPerson; removeLabel: string; onRemove?: () => void }) {
  return (
    <div data-slot="picked-person" className="flex min-h-13 items-center gap-2.5 rounded-lg border border-border bg-surface-2 py-1 pr-1 pl-3">
      <PersonLine person={person}>
        {onRemove && (
          <Button type="button" variant="ghost" size="icon-touch" aria-label={removeLabel} onClick={onRemove}>
            <X aria-hidden="true" />
          </Button>
        )}
      </PersonLine>
    </div>
  )
}
