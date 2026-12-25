import { useState } from 'react'
import { mergeTicket } from '@/services/ticketLinks.service'
import type { OpenSubtask } from '@/types/operations'
import { openSubtasksOf } from '@/lib/open-subtasks'
import { OpenSubtasksDialog } from './OpenSubtasksDialog'
import { OperationDialog } from './OperationDialog'
import { ConfirmText } from './patterns/ConfirmText'

export function MergeDialog({ ticketId, onClose, onDone }: { ticketId: number; onClose: () => void; onDone: (mainId: number) => void }) {
  const [other, setOther] = useState('')
  const [open, setOpen] = useState<OpenSubtask[] | null>(null)
  const number = Number(other.replace(/^#/, '').trim())
  const valid = Number.isInteger(number) && number > 0 && number !== ticketId
  if (open)
    return (
      <OpenSubtasksDialog
        open={open}
        action="Merge"
        effect="Merging cancels them."
        submit={() => mergeTicket(ticketId, number, true)}
        onBack={() => setOpen(null)}
        onDone={() => onDone(number)}
      />
    )
  return (
    <OperationDialog
      title="Merge into another ticket"
      description={`Ticket #${ticketId}`}
      submitLabel="Merge"
      busyLabel="Merging…"
      valid={valid}
      missing={number === ticketId ? 'That is this ticket.' : 'Enter a ticket number.'}
      reloadOnConflict={false}
      onClose={onClose}
      onDone={() => onDone(number)}
      onFailure={(failure) => {
        const found = openSubtasksOf(failure)
        if (found) setOpen(found)
        return !!found
      }}
      submit={() => mergeTicket(ticketId, number)}
    >
      <ConfirmText>
        The employee keeps this ticket and writes here as before, but support works on the other one. When that one is resolved, this
        one is resolved too.
      </ConfirmText>
      <label className="field">
        Which ticket is about the same problem?
        <input
          aria-label="Ticket to merge into"
          className="!w-[140px]"
          inputMode="numeric"
          placeholder="1042"
          value={other}
          onChange={(event) => setOther(event.target.value)}
        />
      </label>
    </OperationDialog>
  )
}
