import { useState } from 'react'
import type { SlaSettings, SystemSettings } from '@/services/settings.service'
import { SettingsBlock, SettingsFooter } from '@/components/settings/SettingsUI'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'

const priorityTone = { Critical: 'danger', High: 'warning', Medium: 'info', Low: 'neutral' } as const
const head = 'h-10 px-4 py-0 text-left align-middle text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase first:pl-0'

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

export function ResponseTargetSettings({
  part,
  values,
  saving,
  onSave,
}: {
  part: 'targets' | 'hours'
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
  const outOfOrder = priorities
    .map(([name]) => name)
    .filter((name) => {
      const response = `sla${name}ResponseMinutes` as Key
      const resolution = `sla${name}ResolutionMinutes` as Key
      return (
        !invalidHours.includes(response) &&
        !invalidHours.includes(resolution) &&
        Number(hours[resolution]) < Number(hours[response])
      )
    })
  const dayLength = draft.businessDayEndMinute - draft.businessDayStartMinute
  const problem = !draft.businessDays.length
    ? 'Choose at least one working day.'
    : dayLength <= 0
      ? 'The working day must end after it starts.'
      : timezones.length && !timezones.includes(draft.businessTimezone) && draft.businessTimezone !== 'UTC'
        ? 'Choose a timezone from the list.'
        : invalidHours.length || outOfOrder.length
          ? 'Fix the highlighted targets above.'
          : ''
  const changes: Partial<SystemSettings> = {}
  for (const key of keys) {
    const minutes = Math.round(Number(hours[key]) * 60)
    if (minutes !== values[key]) changes[key] = minutes
  }
  for (const key of Object.keys(draft) as (keyof typeof draft)[])
    if (JSON.stringify(draft[key]) !== JSON.stringify(values[key]))
      (changes as Record<string, unknown>)[key] = draft[key]
  const targets = part === 'targets'
  return (
    <form
      aria-label={targets ? 'Priority and response targets' : 'Business hours'}
      onSubmit={(event) => {
        event.preventDefault()
        if (problem || !Object.keys(changes).length) return
        void onSave(changes)
      }}
    >
      {targets ? (
      <SettingsBlock>
        <label className="grid gap-1.5 text-label font-medium">
          Default priority for new tickets
          <NativeSelect
            wrapperClassName="w-[200px]"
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
          </NativeSelect>
          <span className="text-caption font-normal text-muted-foreground">
            A manager of the ticket’s team can change it.
            {dayLength > 0 && ` A business day here is ${(dayLength / 60).toFixed(dayLength % 60 ? 1 : 0)} hours.`}
          </span>
        </label>
        <div className="relative max-w-full overflow-x-auto">
          <table className="phone-rows w-full border-collapse text-small max-sm:[--phone-row-end:0px] max-sm:[--phone-row-start:0px] sm:min-w-[480px]">
            <thead className="border-b border-border">
              <tr>
                <th scope="col" className={head}>Priority</th>
                <th scope="col" className={head}>First response within</th>
                <th scope="col" className={head}>Resolved within</th>
              </tr>
            </thead>
            <tbody>
              {priorities.map(([name]) => (
                <tr key={name} className="border-b border-border last:border-b-0">
                  <th scope="row" className="py-2.5 pr-4 text-left font-normal">
                    <Badge tone={priorityTone[name]}>{name}</Badge>
                  </th>
                  {(['Response', 'Resolution'] as const).map((kind) => {
                    const key = `sla${name}${kind}Minutes` as Key
                    return (
                      <td key={kind} data-cell="line" className="px-4 py-2.5 max-sm:!flex max-sm:items-center max-sm:justify-between max-sm:!text-small">
                        <span aria-hidden="true" className="sm:hidden">{kind === 'Response' ? 'First response within' : 'Resolved within'}</span>
                        <span className="inline-flex items-center gap-2 text-muted-foreground">
                          <Input
                            className="w-[88px] tabular-nums"
                            type="number"
                            inputMode="decimal"
                            aria-label={`${name} ${kind === 'Response' ? 'first response' : 'resolution'} target in hours`}
                            min={0.25}
                            max={MAX_HOURS}
                            step={0.25}
                            value={hours[key]}
                            aria-invalid={invalidHours.includes(key) || (kind === 'Resolution' && outOfOrder.includes(name))}
                            disabled={saving}
                            onChange={(event) => setHours({ ...hours, [key]: event.target.value })}
                          />
                          hours
                        </span>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {invalidHours.length > 0 && (
          <p className="m-0 text-small text-danger" role="status">
            Each highlighted target must be between 1 minute and {MAX_HOURS} hours.
          </p>
        )}
        {outOfOrder.length > 0 && (
          <p className="m-0 text-small text-danger" role="status">
            Resolved within can’t be shorter than first response ({outOfOrder.join(', ')}).
          </p>
        )}
        <label className="inline-flex items-center gap-2 text-small">
          <Checkbox
            aria-labelledby="critical-around-clock"
            checked={draft.slaCriticalAroundClock}
            disabled={saving}
            onCheckedChange={(checked) => setDraft({ ...draft, slaCriticalAroundClock: checked === true })}
          />
          <span id="critical-around-clock">Critical tickets count around the clock (nights and weekends too)</span>
        </label>
      </SettingsBlock>
      ) : (
      <SettingsBlock>
        <fieldset aria-label="Business hours" className="m-0 grid gap-4 border-0 p-0">
          <label className="grid gap-1.5 text-label font-medium">
            Timezone
            <Input
              className="w-[240px]"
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
          <div className="grid gap-1.5">
            <span id="working-days" className="text-label font-medium">Working days</span>
            <div className="flex flex-wrap gap-2" role="group" aria-labelledby="working-days">
              {weekdays.map((label, index) => {
                const day = index + 1
                const on = draft.businessDays.includes(day)
                return (
                  <label
                    key={label}
                    className="inline-flex h-9 min-w-12 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-input bg-card px-3 text-label has-[:checked]:border-primary has-[:checked]:bg-primary-soft has-[:checked]:text-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={on}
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
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="grid gap-1.5 text-label font-medium">
              Opens at
              <Input
                className="w-[140px]"
                type="time"
                value={time(draft.businessDayStartMinute)}
                disabled={saving}
                onChange={(event) =>
                  event.target.value && setDraft({ ...draft, businessDayStartMinute: minutesOf(event.target.value) })
                }
              />
            </label>
            <label className="grid gap-1.5 text-label font-medium">
              Closes at
              <Input
                className="w-[140px]"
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
      </SettingsBlock>
      )}
      {problem && !(targets && (invalidHours.length || outOfOrder.length)) && (
        <p className="m-0 px-6 max-sm:px-4 pb-5 text-small text-danger" role="status">{problem}</p>
      )}
      <SettingsFooter note={targets ? 'Applies to new tickets and tickets whose priority changes. When a ticket is late, its team’s managers are told.' : undefined}>
        <Button type="submit" disabled={saving || !!problem || !Object.keys(changes).length}>
          {targets ? 'Save targets' : 'Save business hours'}
        </Button>
      </SettingsFooter>
    </form>
  )
}
