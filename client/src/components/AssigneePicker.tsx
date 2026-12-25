import { useCallback } from 'react'
import api from '@/services/api'
import { PersonSearch, PickedPerson, type FoundPerson } from './patterns/PersonSearch'

export function AssigneePicker({
  url,
  label,
  value,
  onChange,
  compatible = true,
  incompatibleText,
  disabledText,
  optional = false,
}: {
  url: string | null
  label: string
  value: FoundPerson | null
  onChange: (person: FoundPerson | null) => void
  compatible?: boolean
  incompatibleText?: string
  disabledText?: string
  optional?: boolean
}) {
  const find = useCallback(
    async (search: string, signal: AbortSignal) =>
      url ? (await api.get<FoundPerson[]>(url, { params: { search }, signal })).data : [],
    [url],
  )
  return (
    <div className="field" data-picker={label}>
      <span>
        {label}
        {optional && <span className="ml-1.5 text-caption font-normal text-muted-foreground">Optional</span>}
      </span>
      {value ? (
        <PickedPerson person={value} removeLabel={`Remove ${label.toLowerCase()}`} onRemove={() => onChange(null)} />
      ) : url ? (
        <PersonSearch key={url} label={`${label} search`} find={find} onPick={onChange} />
      ) : (
        <p className="m-0 text-small font-normal text-muted-foreground">{disabledText}</p>
      )}
      {value && !compatible && (
        <p className="m-0 text-caption text-danger" role="alert">{incompatibleText}</p>
      )}
    </div>
  )
}
