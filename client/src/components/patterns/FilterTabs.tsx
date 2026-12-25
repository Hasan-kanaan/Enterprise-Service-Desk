import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

/**
 * Spec tabs (Label text, 2px primary underline on the active one, 1px border
 * under the row) for switching a list's view. They are filter toggles, not a
 * tablist: each is a button with aria-pressed, as before the redesign.
 */
export function FilterTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  /** Accessible name of the group. */
  label: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (value: T) => void
  className?: string
}) {
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const tab = row.current?.querySelector('[aria-pressed="true"]')
    if (!row.current || !tab) return
    const outer = row.current.getBoundingClientRect()
    const inner = tab.getBoundingClientRect()
    if (inner.left < outer.left) row.current.scrollLeft += inner.left - outer.left - 16
    else if (inner.right > outer.right) row.current.scrollLeft += inner.right - outer.right + 16
  }, [value])
  return (
    <div
      ref={row}
      role="group"
      aria-label={label}
      data-slot="filter-tabs"
      className={cn('flex gap-5 overflow-x-auto border-b border-border px-6 max-sm:px-4', className)}
    >
      {options.map(([option, text]) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={cn(
            '-mb-px-0.5 inline-flex min-h-11 shrink-0 cursor-pointer items-center border-b-2 border-transparent bg-transparent px-0 text-label whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
            value === option && 'border-primary text-foreground',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  )
}
