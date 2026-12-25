import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SearchInput } from './SearchInput'
import { cn } from '@/lib/utils'

const SEARCH_FROM = 9

export function FilterPopover({
  label,
  title,
  allLabel,
  options,
  selected,
  onChange,
  className,
}: {
  label: string
  title: string
  allLabel: string
  options: { value: string; label: string }[]
  selected: string[]
  onChange: (values: string[]) => void
  className?: string
}) {
  const groupId = useId()
  const [search, setSearch] = useState('')
  const count = selected.length
  const searchable = options.length >= SEARCH_FROM
  const wanted = search.trim().toLocaleLowerCase()
  const shown = searchable && wanted ? options.filter((option) => option.label.toLocaleLowerCase().includes(wanted)) : options
  const toggle = (value: string) =>
    onChange(selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value])
  return (
    <Popover onOpenChange={() => setSearch('')}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="filter-popover-trigger"
          data-filter={label}
          className={cn(
            'inline-flex h-[38px] shrink-0 cursor-pointer items-center gap-2 rounded-md border border-input bg-surface-2 px-3 text-body whitespace-nowrap text-foreground transition-colors outline-none hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:border-ring',
            count > 0 && 'border-primary',
            className,
          )}
        >
          <span className="sr-only">{label}: </span>
          {count ? `${title} · ${count}` : allLabel}
          <ChevronDown aria-hidden="true" className="size-4 text-placeholder" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="min-w-[200px] p-0" aria-label={label}>
        {searchable && (
          <div className="border-b border-border p-2">
            <SearchInput aria-label={`Search ${label.toLowerCase()}`} placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
        )}
        <div role="group" aria-labelledby={groupId} className="grid max-h-[min(320px,50svh)] gap-0.5 overflow-y-auto p-1">
          <span id={groupId} className="sr-only">{label}</span>
          {shown.map((option) => (
            <label
              key={option.value}
              className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-small whitespace-nowrap text-foreground hover:bg-surface-3"
            >
              <Checkbox checked={selected.includes(option.value)} onCheckedChange={() => toggle(option.value)} />
              {option.label}
            </label>
          ))}
          {!shown.length && <p className="m-0 px-2.5 py-2 text-small text-muted-foreground">Nothing matches.</p>}
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-border px-3 py-2">
          <span className="text-caption text-muted-foreground" aria-live="polite">{count} selected</span>
          <Button variant="link" size="sm" className="h-auto" disabled={!count} onClick={() => onChange([])}>
            Clear
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
