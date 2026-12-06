import { useState } from 'react'
import type { SlaSettings, SystemSettings } from '@/services/settings.service'

const priorities = [
  ['Critical', 'CRITICAL'],
  ['High', 'HIGH'],
  ['Medium', 'MEDIUM'],
  ['Low', 'LOW'],
] as const
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MAX_HOURS = 90 * 24

const time = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
const minutesOf = (value: string) => {
  const [h, m] = value.split(':').map(Number)
  return h * 60 + m
}
const timezones = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf(key: string): string[] }).supportedValuesOf('timeZone')
  } catch {
    return []
  }
})()

type Key = `sla${'Critical' | 'High' | 'Medium' | 'Low'}${'Response' | 'Resolution'}Minutes`

/** Default priority, the target table (in hours) and the business hours. */
export function ResponseTargetSettings({
  values,
  saving,
  onSave,
}: {
  values: SystemSettings
  saving: boolean
  onSave: (changes: Partial<SystemSettings>) => Promise<boolean>
}) {
  const keys = priorities.flatMap(([name]) =>
    (['Response', 'Resolution'] as const).map((kind) => `sla${name}${kind}Minutes` as Key),
  )
  const [hours, setHours] = useState<Record<string, string>>(() =>
    Object.fromEntries(keys.map((key) => [key, String(values[key] / 60)])),
  )
  const [draft, setDraft] = useState<Omit<SlaSettings, Key>>(() => ({
    defaultPriority: values.defaultPriority,
    slaCriticalAroundClock: values.slaCriticalAroundClock,
    businessTimezone: values.businessTimezone,
    businessDays: values.businessDays,
    businessDayStartMinute: values.businessDayStartMinute,
    businessDayEndMinute: values.businessDayEndMinute,
  }))
  const invalidHours = keys.filter((key) => {
    const value = Number(hours[key])
    return hours[key] === '' || !Number.isFinite(value) || value * 60 < 1 || value > MAX_HOURS
  })
  const dayLength = draft.businessDayEndMinute - draft.businessDayStartMinute
  const problem = !draft.businessDays.length
    ? 'Choose at least one working day.'
    : dayLength <= 0
      ? 'The working day must end after it starts.'
      : timezones.length && !timezones.includes(draft.businessTimezone) && draft.businessTimezone !== 'UTC'
        ? 'Choose a timezone from the list.'
        : invalidHours.length
          ? `Targets must be between 1 minute and ${MAX_HOURS} hours.`
          : ''
  const changes: Partial<SystemSettings> = {}
  for (const key of keys) {
    const minutes = Math.round(Number(hours[key]) * 60)
    if (minutes !== values[key]) changes[key] = minutes
  }
  for (const key of Object.keys(draft) as (keyof typeof draft)[])
    if (JSON.stringify(draft[key]) !== JSON.stringify(values[key]))
      (changes as Record<string, unknown>)[key] = draft[key]
  return (
    <form
      className="response-targets"
      aria-label="Priority and response targets"
      onSubmit={(event) => {
        event.preventDefault()
        if (problem || !Object.keys(changes).length) return
        void onSave(changes)
      }}
    >
      <p className="muted">
        New tickets start at the default priority; the responsible manager or
        team lead changes it. Targets count business hours (a business day here
        is {(dayLength / 60).toFixed(dayLength % 60 ? 1 : 0)} hours). Waiting on
        the requester pauses the resolution clock, not the first response.
        Changing a target applies to new tickets and to tickets whose priority
        changes.
      </p>
      <label className="field">
        Default priority for new tickets
        <select
          value={draft.defaultPriority}
          disabled={saving}
          onChange={(event) =>
            setDraft({ ...draft, defaultPriority: event.target.value as SlaSettings['defaultPriority'] })
          }
        >
          {priorities.map(([label, value]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <table className="target-table">
        <thead>
          <tr>
            <th scope="col">Priority</th>
            <th scope="col">First response within</th>
            <th scope="col">Resolved within</th>
          </tr>
        </thead>
        <tbody>
          {priorities.map(([name]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              {(['Response', 'Resolution'] as const).map((kind) => {
                const key = `sla${name}${kind}Minutes` as Key
                return (
                  <td key={kind}>
                    <span className="settings-number">
                      <input
                        type="number"
                        inputMode="decimal"
                        aria-label={`${name} ${kind === 'Response' ? 'first response' : 'resolution'} target in hours`}
                        min={0.25}
                        max={MAX_HOURS}
                        step={0.25}
                        value={hours[key]}
                        aria-invalid={invalidHours.includes(key)}
                        disabled={saving}
                        onChange={(event) => setHours({ ...hours, [key]: event.target.value })}
                      />
                      <span className="muted">hours</span>
                    </span>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <label className="check-option">
        <input
          type="checkbox"
          checked={draft.slaCriticalAroundClock}
          disabled={saving}
          onChange={(event) => setDraft({ ...draft, slaCriticalAroundClock: event.target.checked })}
        />
        Critical tickets count around the clock (nights and weekends too)
      </label>
      <fieldset className="business-hours">
        <legend>Business hours</legend>
        <label className="field">
          Timezone
          <input
            list="business-timezones"
            value={draft.businessTimezone}
            disabled={saving}
            onChange={(event) => setDraft({ ...draft, businessTimezone: event.target.value.trim() })}
          />
          <datalist id="business-timezones">
            {timezones.map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
        </label>
        <div className="weekday-picker" role="group" aria-label="Working days">
          {weekdays.map((label, index) => {
            const day = index + 1
            return (
              <label key={label} className="check-option">
                <input
                  type="checkbox"
                  checked={draft.businessDays.includes(day)}
                  disabled={saving}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      businessDays: event.target.checked
                        ? [...draft.businessDays, day].sort()
                        : draft.businessDays.filter((d) => d !== day),
                    })
                  }
                />
                {label}
              </label>
            )
          })}
        </div>
        <div className="form-columns">
          <label className="field">
            Opens at
            <input
              type="time"
              value={time(draft.businessDayStartMinute)}
              disabled={saving}
              onChange={(event) =>
                event.target.value && setDraft({ ...draft, businessDayStartMinute: minutesOf(event.target.value) })
              }
            />
          </label>
          <label className="field">
            Closes at
            <input
              type="time"
              value={time(draft.businessDayEndMinute === 1440 ? 1439 : draft.businessDayEndMinute)}
              disabled={saving}
              onChange={(event) =>
                event.target.value && setDraft({ ...draft, businessDayEndMinute: minutesOf(event.target.value) })
              }
            />
          </label>
        </div>
      </fieldset>
      {problem && (
        <p className="field-error" role="status">
          {problem}
        </p>
      )}
      <button className="button primary" disabled={saving || !!problem || !Object.keys(changes).length}>
        Save priority &amp; targets
      </button>
    </form>
  )
}
