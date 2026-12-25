import { useEffect, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import api from '@/services/api'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { PersonSearch, PickedPerson, type FoundPerson } from './patterns/PersonSearch'

export type PersonKind = 'agent' | 'requester'

const people = async (params: Record<string, string | number>, signal: AbortSignal) =>
  (await api.get<FoundPerson[]>('/ticket-options/people', { params, signal })).data

const finders: Record<PersonKind, (search: string, signal: AbortSignal) => Promise<FoundPerson[]>> = {
  agent: (search, signal) => people({ kind: 'agent', search }, signal),
  requester: (search, signal) => people({ kind: 'requester', search }, signal),
}

function useChosenPerson(kind: PersonKind, value: number | undefined) {
  const [chosen, setChosen] = useState<FoundPerson | null>(null)
  const known = chosen?.id === value
  useEffect(() => {
    if (!value || known) return
    const controller = new AbortController()
    people({ kind, id: value }, controller.signal)
      .then((found) => setChosen(found[0] ?? { id: value, displayName: `#${value}` }))
      .catch(() => {
        if (!controller.signal.aborted) setChosen({ id: value, displayName: `#${value}` })
      })
    return () => controller.abort()
  }, [kind, known, value])
  return [known ? chosen : null, setChosen] as const
}

type Props = {
  kind: PersonKind
  label: string
  value?: number
  onChange: (id: number | undefined) => void
}

export function PersonField({ kind, label, value, onChange }: Props) {
  const [chosen, setChosen] = useChosenPerson(kind, value)
  return (
    <div className="field">
      <span>{label}</span>
      {value ? (
        <PickedPerson
          person={chosen ?? { id: value, displayName: '…' }}
          removeLabel={`Remove ${label.toLowerCase()}`}
          onRemove={() => onChange(undefined)}
        />
      ) : (
        <PersonSearch
          label={label}
          find={finders[kind]}
          onPick={(person) => {
            setChosen(person)
            onChange(person.id)
          }}
        />
      )}
    </div>
  )
}

export function PersonFilter({ kind, label, value, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useChosenPerson(kind, value)
  if (value)
    return (
      <span data-slot="person-filter" className="inline-flex h-[38px] max-w-full items-center rounded-md border border-primary bg-surface-2 pl-3 text-body">
        <span className="truncate">{label}: {chosen?.displayName ?? '…'}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-touch"
          aria-label={`Clear ${label.toLowerCase()} filter`}
          onClick={() => onChange(undefined)}
        >
          <X aria-hidden="true" />
        </Button>
      </span>
    )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="person-filter"
          className="inline-flex h-[38px] w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-surface-2 px-3 text-body whitespace-nowrap text-foreground outline-none hover:bg-surface-3 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
        >
          <span className="sr-only">Filter by {label.toLowerCase()}: </span>
          Any {label.toLowerCase()}
          <ChevronDown aria-hidden="true" className="size-4 text-placeholder" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-2" aria-label={`Filter by ${label.toLowerCase()}`}>
        <PersonSearch
          label={`Search ${label.toLowerCase()}`}
          find={finders[kind]}
          autoFocus
          onPick={(person) => {
            setChosen(person)
            setOpen(false)
            onChange(person.id)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
