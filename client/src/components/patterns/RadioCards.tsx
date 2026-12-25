import { useId, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function RadioCards<T extends string>({
  legend,
  value,
  options,
  onChange,
  disabled,
  className,
}: {
  legend: string
  value: T
  options: { value: T; label: string; description?: ReactNode; badge?: ReactNode }[]
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
}) {
  const name = useId()
  return (
    <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" disabled={disabled}>
      <legend className="mb-2 p-0 text-label">{legend}</legend>
      <div className={cn('grid gap-3', className)}>
        {options.map((option) => (
          <label
            key={option.value}
            data-selected={option.value === value}
            className="flex cursor-pointer items-start gap-3 rounded-lg border border-input p-3.5 transition-colors has-checked:border-primary has-checked:bg-primary-soft has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-not-allowed has-disabled:opacity-50"
          >
            <input
              type="radio"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              name={name}
              value={option.value}
              aria-label={option.label}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            <span className="grid min-w-0 gap-0.5">
              <span className="flex flex-wrap items-center gap-2 text-label text-foreground">
                {option.label}
                {option.badge}
              </span>
              {option.description && <span className="text-caption text-muted-foreground">{option.description}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
