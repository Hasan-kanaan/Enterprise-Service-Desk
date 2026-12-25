import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { TicketInput } from '@/types/tickets'
import { sameField } from '@/lib/ticket-edits'

export function UnsavedTicketText({
  base,
  mine,
  onClose,
}: {
  base: TicketInput
  mine: TicketInput
  onClose: () => void
}) {
  const parts = (['title', 'description'] as const).filter((field) => !sameField(field, base, mine))
  const text = parts.map((field) => mine[field].trim()).join('\n\n')
  return (
    <div className="unsaved-ticket-text grid min-w-0 gap-2 border-b border-border p-6 text-small max-sm:p-4" role="alert">
      <p className="m-0 font-medium text-foreground">This ticket can't be edited any more, so nothing was saved.</p>
      {text && (
        <>
          <p className="m-0 text-muted-foreground">Your text is still here. Copy it to use it in a message.</p>
          <div className="max-h-48 overflow-auto rounded-md bg-surface-2 px-3 py-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
            {text}
          </div>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {text && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() =>
              void navigator.clipboard
                .writeText(text)
                .then(() => toast.success('Copied'))
                .catch(() => toast.error('Could not copy. Select the text and copy it yourself.'))
            }
          >
            Copy my text
          </Button>
        )}
        <Button type="button" size="sm" variant="secondary" onClick={onClose}>
          Close editor
        </Button>
      </div>
    </div>
  )
}
