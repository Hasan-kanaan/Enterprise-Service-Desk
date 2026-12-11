import { useEffect, useId, useState } from 'react'
import { X } from 'lucide-react'
import api from '@/services/api'
import { useDebouncedValue } from '@/hooks/usePagedList'

type Person = { id: number; displayName: string }
export type PersonKind = 'agent' | 'manager' | 'requester'

const people = async (params: Record<string, string | number>, signal: AbortSignal) =>
  (await api.get<Person[]>('/ticket-options/people', { params, signal })).data

/**
 * Filters a list by one person: type at least two letters, pick a name.
 * `value` is the chosen id (from the URL); its name is looked up once.
 */
export function PersonFilter({
  kind,
  label,
  value,
  onChange,
}: {
  kind: PersonKind
  label: string
  value?: number
  onChange: (id: number | undefined) => void
}) {
  const listId = useId()
  const [text, setText] = useState('')
  const search = useDebouncedValue(text)
  const [matches, setMatches] = useState<Person[]>([])
  const [chosen, setChosen] = useState<Person | null>(null)

  useEffect(() => {
    if (!value) return
    const controller = new AbortController()
    people({ kind, id: value }, controller.signal)
      .then((found) => setChosen(found[0] ?? { id: value, displayName: `#${value}` }))
      .catch(() => {
        if (!controller.signal.aborted) setChosen({ id: value, displayName: `#${value}` })
      })
    return () => controller.abort()
  }, [kind, value])

  useEffect(() => {
    if (value || search.trim().length < 2) return
    const controller = new AbortController()
    people({ kind, search: search.trim() }, controller.signal)
      .then(setMatches)
      .catch(() => {
        if (!controller.signal.aborted) setMatches([])
      })
    return () => controller.abort()
  }, [kind, search, value])

  if (value)
    return (
      <span className="filter-chip">
        {label}: {chosen?.id === value ? chosen.displayName : '…'}
        <button
          type="button"
          className="icon-button"
          aria-label={`Clear ${label.toLowerCase()} filter`}
          onClick={() => {
            setText('')
            setMatches([])
            onChange(undefined)
          }}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </span>
    )
  return (
    <label className="person-filter">
      <span className="sr-only">{`Filter by ${label.toLowerCase()}`}</span>
      <input
        list={listId}
        value={text}
        maxLength={120}
        placeholder={`Any ${label.toLowerCase()}`}
        onChange={(event) => {
          const next = event.target.value
          const picked = matches.find((person) => person.displayName === next)
          if (picked) {
            setChosen(picked)
            onChange(picked.id)
          } else setText(next)
        }}
      />
      <datalist id={listId}>
        {(search.trim().length >= 2 ? matches : []).map((person) => (
          <option key={person.id} value={person.displayName} />
        ))}
      </datalist>
    </label>
  )
}
