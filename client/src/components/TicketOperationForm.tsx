import { DECLINE_REASON_MIN, REOPEN_REASON_MIN } from '@/lib/ticket-rules'
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getTicketLinks } from '@/services/ticketLinks.service'
import { declineCategories } from '@/types/tickets'
import type { DeclineCategory, TicketDetail, TicketStatus } from '@/types/tickets'
import { Checkbox } from '@/components/ui/checkbox'
import { OperationDialog } from './OperationDialog'
import type { OpenSubtask } from '@/types/operations'
import { AssignmentDialog } from './AssignmentDialog'
import { openSubtasksOf } from '@/lib/open-subtasks'
import { OpenSubtasksDialog } from './OpenSubtasksDialog'
import { ConfirmText } from './patterns/ConfirmText'
import { Notice } from './patterns/Notice'
import { ReasonField } from './patterns/ReasonField'
import { transitionTicket } from '@/services/operations.service'
import { closeTicket, declineTicket, reopenTicket } from '@/services/tickets.service'
import { declineCategoryLabels, isTerminal, statusLabels } from '@/types/ticketPresentation'

export type TicketAction = 'assignment' | 'status' | 'close' | 'reopen' | 'decline'

type Props = {
  action: TicketAction
  ticket: TicketDetail
  statuses: TicketStatus[]
  onClose: () => void
  onDone: () => void
  onReload: () => void
}

export function TicketOperationForm(props: Props) {
  const Dialog = dialogs[props.action]
  return <Dialog {...props} />
}

const about = (ticket: TicketDetail) => `#${ticket.id} · ${ticket.title}`

function AssignDialog({ ticket, onClose, onDone, onReload }: Props) {
  return (
    <AssignmentDialog
      ticket={{ ...ticket, assignedTeam: ticket.ownership.team, assignedAgent: ticket.ownership.agent }}
      onClose={onClose}
      onReload={onReload}
      onDone={onDone}
    />
  )
}

const statusAction: Partial<Record<TicketStatus, [string, string]>> = {
  RESOLVED: ['Resolve ticket', 'Resolving…'],
}

function StatusDialog({ ticket, statuses, onClose, onDone, onReload }: Props) {
  const [opened] = useState(ticket.status)
  const [status, setStatus] = useState<TicketStatus | ''>('')
  const [summary, setSummary] = useState('')
  const [question, setQuestion] = useState('')
  const [resolveLinked, setResolveLinked] = useState(true)
  const [open, setOpen] = useState<OpenSubtask[] | null>(null)
  const merged = (ticket.mergedTickets ?? []).filter((item) => !isTerminal(item.status))
  const links = useResource(useCallback((signal: AbortSignal) => getTicketLinks(ticket.id, signal), [ticket.id]))
  const needsExplanation = status === 'WAITING_FOR_EMPLOYEE' || status === 'BLOCKED'
  const resolvable = links.data?.incident?.resolvable ?? 0
  const missing = !status
    ? 'Choose a status.'
    : status === 'RESOLVED' && !summary.trim()
      ? 'Write what fixed it.'
      : needsExplanation && !question.trim()
        ? status === 'BLOCKED' ? 'Say why it is blocked.' : 'Write what you need.'
        : undefined
  const [submitLabel, busyLabel] = (status && statusAction[status]) || ['Change status', 'Changing…']
  const change = async (openSubtasksConfirmed = false) => {
    const { linkedResolution: linked } = await transitionTicket(
      ticket.id,
      status as TicketStatus,
      status === 'RESOLVED' ? summary.trim() : undefined,
      opened,
      status === 'RESOLVED' && resolvable > 0 && resolveLinked,
      {
        ...(needsExplanation ? { message: question.trim() } : {}),
        ...(openSubtasksConfirmed ? { openSubtasksConfirmed } : {}),
      },
    )
    if (linked?.resolved.length)
      toast.success(`Also resolved ${linked.resolved.length} affected ticket${linked.resolved.length === 1 ? '' : 's'}`)
    if (linked?.skipped.length)
      toast.warning(`Not resolved: ${linked.skipped.map((item) => `#${item.id} (${item.message})`).join(', ')}`, { duration: 12000 })
  }
  if (open)
    return (
      <OpenSubtasksDialog
        open={open}
        action="Resolve"
        effect="After that, subtasks can’t be changed."
        submit={() => change(true)}
        onBack={() => setOpen(null)}
        onDone={onDone}
        onReload={onReload}
      />
    )
  return (
    <OperationDialog
      title="Change status"
      description={about(ticket)}
      submitLabel={submitLabel}
      busyLabel={busyLabel}
      valid={!missing}
      missing={missing}
      onClose={onClose}
      onReload={onReload}
      onDone={onDone}
      onFailure={(failure) => {
        const found = openSubtasksOf(failure)
        if (found) setOpen(found)
        return !!found
      }}
      submit={() => change()}
    >
      <label className="field">
        New status
        <select
          aria-label="Next ticket status"
          required
          value={status}
          onChange={(event) => setStatus(event.target.value as TicketStatus)}
        >
          <option value="">Choose a status</option>
          {statuses.map((value) => (
            <option key={value} value={value}>{statusLabels[value]}</option>
          ))}
        </select>
      </label>
      {needsExplanation && (
        <ReasonField
          key={status}
          label={status === 'BLOCKED' ? 'Why is it blocked?' : 'What do you need from the employee?'}
          ariaLabel="Message to the employee"
          hint="Sent as a message in the conversation, together with the status."
          rows={4}
          maxLength={4000}
          value={question}
          onChange={setQuestion}
        />
      )}
      {status === 'RESOLVED' && (
        <>
          <Notice tone="warning">
            Resolving ends this work cycle. The details and all subtasks, finished or not, can’t be changed after that.
          </Notice>
          <ReasonField
            label="What fixed it"
            ariaLabel="Resolution summary"
            hint="The requester sees this. Say what was wrong, what you did and how you checked it."
            rows={4}
            maxLength={4000}
            value={summary}
            onChange={setSummary}
          />
          {merged.length > 0 && (
            <Notice>
              {merged.map((item) => `#${item.id}`).join(', ')} {merged.length === 1 ? 'is' : 'are'} merged into this ticket and{' '}
              {merged.length === 1 ? 'is' : 'are'} resolved with the same text. Everyone gets exactly this text. Leave out names and
              personal details.
            </Notice>
          )}
          {resolvable > 0 && (
            <label className="flex cursor-pointer items-start gap-2.5 text-small">
              <Checkbox
                className="mt-0.5"
                aria-label="Also resolve affected tickets"
                checked={resolveLinked}
                onCheckedChange={(checked) => setResolveLinked(checked === true)}
              />
              <span>
                Also resolve the {resolvable} affected ticket{resolvable === 1 ? '' : 's'} still open, with this text. Their requesters
                are told.
              </span>
            </label>
          )}
        </>
      )}
    </OperationDialog>
  )
}

function CloseDialog({ ticket, onClose, onDone, onReload }: Props) {
  return (
    <OperationDialog
      size="confirm"
      title="Close this ticket?"
      submitLabel="Close ticket"
      busyLabel="Closing…"
      onClose={onClose}
      onReload={onReload}
      onDone={onDone}
      submit={() => closeTicket(ticket.id)}
    >
      <ConfirmText>The requester and support can still read it. It can be reopened later.</ConfirmText>
    </OperationDialog>
  )
}

function DeclineDialog({ ticket, onClose, onDone, onReload }: Props) {
  const [opened] = useState(ticket.status)
  const [category, setCategory] = useState<DeclineCategory | ''>('')
  const [reason, setReason] = useState('')
  const enough = reason.trim().length >= DECLINE_REASON_MIN
  return (
    <OperationDialog
      destructive
      title="Decline this request"
      description={about(ticket)}
      submitLabel="Decline request"
      busyLabel="Declining…"
      valid={!!category && enough}
      missing={!category ? 'Choose a category and write a reason.' : 'Write a reason.'}
      onClose={onClose}
      onReload={onReload}
      onDone={onDone}
      submit={() => declineTicket(ticket.id, category as DeclineCategory, reason.trim(), opened)}
    >
      <Notice tone="warning">
        This ends the ticket for good. The requester is told by email and in the app, with your reason. It can’t be reopened and the
        conversation closes. Open subtasks stay as they are.
      </Notice>
      <label className="field">
        Category
        <select
          aria-label="Reason category"
          required
          value={category}
          onChange={(event) => setCategory(event.target.value as DeclineCategory | '')}
        >
          <option value="">Choose a category</option>
          {declineCategories.map((value) => (
            <option key={value} value={value}>{declineCategoryLabels[value]}</option>
          ))}
        </select>
      </label>
      <ReasonField
        label="Reason"
        ariaLabel="Reason for declining"
        hint={`The requester sees this. At least ${DECLINE_REASON_MIN} characters.`}
        rows={4}
        minLength={DECLINE_REASON_MIN}
        maxLength={2000}
        value={reason}
        onChange={setReason}
      />
    </OperationDialog>
  )
}

function ReopenDialog({ ticket, onClose, onDone, onReload }: Props) {
  const [reason, setReason] = useState('')
  return (
    <OperationDialog
      title="Reopen ticket"
      description={about(ticket)}
      submitLabel="Reopen ticket"
      busyLabel="Reopening…"
      valid={reason.trim().length >= REOPEN_REASON_MIN}
      missing="Write a reason."
      onClose={onClose}
      onReload={onReload}
      onDone={onDone}
      submit={() => reopenTicket(ticket.id, reason.trim())}
    >
      <ConfirmText>A new work cycle starts. Earlier subtasks stay as they are.</ConfirmText>
      <ReasonField
        label="Reason"
        ariaLabel="Reopening reason"
        hint={`The requester sees this. At least ${REOPEN_REASON_MIN} characters.`}
        rows={4}
        maxLength={2000}
        value={reason}
        onChange={setReason}
      />
    </OperationDialog>
  )
}

const dialogs: Record<TicketAction, (props: Props) => React.ReactNode> = {
  assignment: AssignDialog,
  status: StatusDialog,
  close: CloseDialog,
  reopen: ReopenDialog,
  decline: DeclineDialog,
}
