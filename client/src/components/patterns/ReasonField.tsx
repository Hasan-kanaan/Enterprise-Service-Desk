import type { ReactNode } from 'react'

export function ReasonField({
  value,
  onChange,
  label = 'Reason',
  hint,
  minLength,
  maxLength = 500,
  rows = 2,
  placeholder,
  disabled,
  ariaLabel,
}: {
  value: string
  onChange: (value: string) => void
  label?: ReactNode
  hint?: ReactNode
  minLength?: number
  maxLength?: number
  rows?: number
  placeholder?: string
  disabled?: boolean
  ariaLabel?: string
}) {
  return (
    <label className="field">
      {label}
      <textarea
        aria-label={ariaLabel}
        className="!min-h-15"
        rows={rows}
        value={value}
        minLength={minLength}
        maxLength={maxLength}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className="flex justify-between gap-4 text-caption font-normal text-muted-foreground">
        <span>{hint}</span>
        <span className="shrink-0 tabular-nums" aria-hidden="true">{value.length} of {maxLength}</span>
      </span>
    </label>
  )
}
