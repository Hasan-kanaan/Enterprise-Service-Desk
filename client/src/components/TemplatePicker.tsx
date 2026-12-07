import { useState } from 'react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import {
  getTemplates,
  renderTemplate,
  type RenderedTemplate,
} from '@/services/replyTemplates.service'

/** "Insert reply template…": fills the chosen template in for this ticket. */
export function TemplatePicker({
  ticketId,
  disabled,
  onInsert,
}: {
  ticketId: number
  disabled?: boolean
  onInsert: (rendered: RenderedTemplate) => void
}) {
  const library = useResource(getTemplates)
  const [busy, setBusy] = useState(false)
  const data = library.data
  const count = (data?.personal.length ?? 0) + (data?.teams.reduce((n, t) => n + t.templates.length, 0) ?? 0)
  if (!data || !count) return null
  const pick = async (id: number) => {
    setBusy(true)
    try {
      onInsert(await renderTemplate(ticketId, id))
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not insert the template.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <label className="template-picker">
      <select
        aria-label="Insert reply template"
        value=""
        disabled={disabled || busy}
        onChange={(event) => {
          const id = Number(event.target.value)
          if (id) void pick(id)
        }}
      >
        <option value="">{busy ? 'Inserting…' : 'Insert reply template…'}</option>
        {data.personal.length > 0 && (
          <optgroup label="My templates">
            {data.personal.map((template) => (
              <option key={template.id} value={template.id}>
                {template.title}
              </option>
            ))}
          </optgroup>
        )}
        {data.teams
          .filter((entry) => entry.templates.length)
          .map((entry) => (
            <optgroup key={entry.team.id} label={entry.team.name}>
              {entry.templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.title}
                </option>
              ))}
            </optgroup>
          ))}
      </select>
    </label>
  )
}
