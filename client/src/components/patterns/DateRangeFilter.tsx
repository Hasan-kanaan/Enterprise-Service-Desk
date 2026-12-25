import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

const short = (value: string) =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

function summary(from: string, to: string) {
  if (from && to) return `${short(from)} – ${short(to)}`
  if (from) return `From ${short(from)}`
  if (to) return `Until ${short(to)}`
  return 'Any date'
}

export function DateRangeFilter({
  label,
  from,
  to,
  onFrom,
  onTo,
  onClear,
  note,
}: {
  label: string
  from: string
  to: string
  onFrom: (value: string) => void
  onTo: (value: string) => void
  onClear: () => void
  note?: string
}) {
  const active = !!(from || to)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="date-range-trigger"
          className={cn(
            'inline-flex h-[38px] shrink-0 cursor-pointer items-center gap-2 rounded-md border border-input bg-surface-2 px-3 text-body whitespace-nowrap text-foreground outline-none hover:bg-surface-3 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30',
            active && 'border-primary',
          )}
        >
          <span className="sr-only">{label}: </span>
          {summary(from, to)}
          <ChevronDown aria-hidden="true" className="size-4 text-placeholder" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="grid w-[240px] gap-3 p-3" aria-label={label}>
        <label className="grid gap-1.5 text-label">
          From
          <Input type="date" aria-label="From date" value={from} max={to || undefined} onChange={(event) => onFrom(event.target.value)} />
        </label>
        <label className="grid gap-1.5 text-label">
          To
          <Input type="date" aria-label="To date" value={to} min={from || undefined} onChange={(event) => onTo(event.target.value)} />
        </label>
        <div className="flex items-center justify-between gap-3">
          <span className="text-caption text-muted-foreground">{note}</span>
          <Button type="button" variant="link" disabled={!active} onClick={onClear}>Clear</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
