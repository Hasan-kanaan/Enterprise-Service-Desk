import { cn } from '@/lib/utils'

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex w-fit rounded-md border border-border bg-surface-2 p-0.5', className)}>
      {options.map(([option, text]) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={cn(
            'min-h-8 cursor-pointer rounded-sm border-0 bg-transparent px-3 text-label whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-10 max-sm:flex-1',
            option === value && 'bg-surface-3 text-foreground',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  )
}
