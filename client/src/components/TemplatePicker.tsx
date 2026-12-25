import { useState } from 'react'
import { FileText, LoaderCircle } from 'lucide-react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { getTemplates, renderTemplate, type RenderedTemplate } from '@/services/replyTemplates.service'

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
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const data = library.data
  const groups = data
    ? [
        { key: 'mine', name: 'My templates', templates: data.personal },
        ...data.teams.map((entry) => ({ key: String(entry.team.id), name: entry.team.name, templates: entry.templates })),
      ].filter((group) => group.templates.length)
    : []
  if (!groups.length) return null
  const pick = async (id: number) => {
    setBusy(true)
    setOpen(false)
    try {
      onInsert(await renderTemplate(ticketId, id))
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not insert the template.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" disabled={disabled || busy} aria-label="Insert reply template" className="px-2">
          {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <FileText aria-hidden="true" />}
          Template
        </Button>
      </PopoverTrigger>
      <PopoverContent className="max-h-[min(360px,60svh)] w-[280px] overflow-y-auto p-1" aria-label="Reply templates">
        {groups.map((group) => (
          <div key={group.key} role="group" aria-label={group.name} className="grid gap-0.5 py-1">
            <span className="px-2.5 py-1 text-overline text-subtle-foreground uppercase">{group.name}</span>
            {group.templates.map((template) => (
              <button
                key={template.id}
                type="button"
                data-template={template.id}
                className="min-h-9 cursor-pointer rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-small text-foreground outline-none [overflow-wrap:anywhere] hover:bg-surface-3 focus-visible:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => void pick(template.id)}
              >
                {template.title}
              </button>
            ))}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  )
}
