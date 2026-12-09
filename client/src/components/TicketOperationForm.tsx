import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getTicketLinks } from '@/services/ticketLinks.service'
import { declineCategories } from '@/types/tickets'
import type { DeclineCategory, TicketDetail, TicketStatus } from '@/types/tickets'
import type { TicketOperations } from '@/types/operations'
import { OperationDialog } from './OperationDialog'
import { AssignmentBoardPicker } from './AssignmentBoardPicker'
import { PeopleLookup } from './PeopleLookup'
import {
  assignManager,
  assignTicket,
  transitionTicket,
} from '@/services/operations.service'
import { declineTicket, reopenTicket } from '@/services/tickets.service'
import { declineCategoryLabels, statusLabels } from '@/types/ticketPresentation'
export type TicketAction =
  'take' | 'transfer' | 'assignment' | 'status' | 'reopen' | 'decline'
const DECLINE_REASON_MIN = 10
export function TicketOperationForm({
  action,
  ticket,
  operations,
  userId,
  onClose,
  onDone,
  onReload,
}: {
  action: TicketAction
  ticket: TicketDetail
  operations: TicketOperations
  userId: number
  onClose: () => void
  onDone: (leftTicket: boolean) => void
  onReload: () => void
}) {
  const [team, setTeam] = useState(
    operations.teams.some((choice) => choice.id === ticket.assignedTeamId)
      ? ticket.assignedTeamId
      : null,
  )
  const [agent, updateAgent] = useState(ticket.assignedAgentId)
  const [agentTeam, setAgentTeam] = useState(ticket.assignedTeamId)
  const compatible = agent === null || team === agentTeam
  const choose = (teamId: number | null, agentId: number | null) => {
    setTeam(teamId)
    updateAgent(agentId)
    setAgentTeam(teamId)
  }
  // The ticket as it was when this dialog opened: if a colleague changes it
  // meanwhile (the page updates live), the save is refused instead of
  // silently overriding their change.
  const [version] = useState(ticket.updatedAt)
  const [manager, setManager] = useState<number | null>(null)
  const [status, setStatus] = useState<TicketStatus | ''>('')
  const [reason, setReason] = useState('')
  const [summary, setSummary] = useState('')
  const [category, setCategory] = useState<DeclineCategory | ''>('')
  const links = useResource(
    useCallback(
      (signal: AbortSignal) =>
        action === 'status' ? getTicketLinks(ticket.id, signal) : Promise.resolve(null),
      [action, ticket.id],
    ),
  )
  const resolvable = links.data?.incident?.resolvable ?? 0
  const [resolveLinked, setResolveLinked] = useState(true)
  const titles = {
    take: 'Take responsibility',
    transfer: 'Transfer responsibility',
    assignment: 'Change assignment',
    status: 'Change ticket status',
    reopen: 'Reopen ticket',
    decline: 'Decline this request',
  }
  return (
    <OperationDialog
      title={titles[action]}
      reopen={action === 'reopen'}
      onClose={onClose}
      onReload={onReload}
      onDone={() => onDone(action === 'transfer' && manager !== userId)}
      valid={
        action === 'assignment'
          ? team !== null && compatible
          : action === 'transfer'
            ? manager !== null
            : action === 'status'
              ? status !== '' &&
                (status !== 'RESOLVED' || !!summary.trim())
              : action === 'reopen'
                ? !!reason.trim()
                : action === 'decline'
                  ? category !== '' &&
                    reason.trim().length >= DECLINE_REASON_MIN
                  : true
      }
      submit={async (intake) => {
        if (action === 'take') return assignManager(ticket.id, userId)
        if (action === 'transfer') return assignManager(ticket.id, manager!)
        if (action === 'assignment')
          return assignTicket(ticket.id, team!, agent, version)
        if (action === 'status')
          return transitionTicket(
            ticket.id,
            status as TicketStatus,
            status === 'RESOLVED' ? summary.trim() : undefined,
            version,
            status === 'RESOLVED' && resolvable > 0 && resolveLinked,
          ).then((result) => {
            const linked = result.linkedResolution
            if (linked?.resolved.length)
              toast.success(
                `Also resolved ${linked.resolved.length} affected ticket${linked.resolved.length === 1 ? '' : 's'}`,
              )
            if (linked?.skipped.length)
              toast.warning(
                `Not resolved: ${linked.skipped.map((item) => `#${item.id} (${item.message})`).join(', ')}`,
                { duration: 12000 },
              )
            return result
          })
        if (action === 'decline')
          return declineTicket(
            ticket.id,
            category as DeclineCategory,
            reason.trim(),
            version,
          )
        return reopenTicket(ticket.id, reason.trim(), intake)
      }}
    >
      {action === 'take' && (
        <p className="muted">
          You will become the responsible manager. The ticket stays NEW until a
          primary team is assigned.
        </p>
      )}
      {action === 'transfer' && (
        <>
          <p className="notice warning">
            The selected manager will take responsibility. This ticket will
            leave your workspace; its team and agent remain unchanged.
          </p>
          <PeopleLookup
            label="Responsible manager"
            value={manager}
            selectedName={manager === ticket.assignedManagerId ? ticket.ownership.manager?.displayName : undefined}
            onChange={setManager}
            url={`/ticket-workspace/tickets/${ticket.id}/people?purpose=manager`}
          />
        </>
      )}
      {action === 'assignment' && (
        <>
          {operations.permissions.assignTeam && (
            <p className="quiet-note">
              Choose a team you manage or a GLOBAL team. Transferring manager
              responsibility is a separate action.
            </p>
          )}
          <AssignmentBoardPicker
            ticketId={ticket.id}
            teamId={team}
            agentId={agent}
            onSelect={choose}
          />
        </>
      )}
      {action === 'status' && (
        <>
          <label className="field">
            Next status
            <select
              aria-label="Next ticket status"
              required
              value={status}
              onChange={(event) =>
                setStatus(event.target.value as TicketStatus)
              }
            >
              <option value="">Choose status</option>
              {operations.permissions.statuses.map((value) => (
                <option key={value} value={value}>
                  {statusLabels[value]}
                </option>
              ))}
            </select>
          </label>
          {status === 'RESOLVED' && (
            <>
              <p className="notice warning">
                Resolving ends this work cycle and freezes ticket details and
                all subtasks, including unfinished subtasks.
              </p>
              <label className="field">
                Resolution summary (visible to requester)
                <textarea
                  aria-label="Resolution summary"
                  required
                  rows={4}
                  maxLength={4000}
                  value={summary}
                  onChange={(event) => setSummary(event.target.value)}
                />
              </label>
              {resolvable > 0 && (
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    aria-label="Also resolve affected tickets"
                    checked={resolveLinked}
                    onChange={(event) => setResolveLinked(event.target.checked)}
                  />
                  Also resolve the {resolvable} affected ticket{resolvable === 1 ? '' : 's'} still open, with this
                  summary. Their requesters are told.
                </label>
              )}
              <p className="muted small">
                Include the problem addressed, the confirmed cause if known,
                the action taken, and how you verified the issue was fixed. If
                the cause is unknown, say so rather than guessing.
              </p>
            </>
          )}
          {status === 'CLOSED' && (
            <p className="notice warning">
              Confirm closure of the resolved ticket. Its work history will be
              preserved.
            </p>
          )}
        </>
      )}
      {action === 'decline' && (
        <>
          <p className="notice warning">
            Declining ends this ticket for good. The requester is told by email
            and in the app, with your reason. It can't be reopened, and the
            conversation closes. Open subtasks stay as they are.
          </p>
          <label className="field">
            Reason category
            <select
              aria-label="Reason category"
              required
              value={category}
              onChange={(event) =>
                setCategory(event.target.value as DeclineCategory | '')
              }
            >
              <option value="">Choose a category</option>
              {declineCategories.map((value) => (
                <option key={value} value={value}>
                  {declineCategoryLabels[value]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Reason (visible to the requester)
            <textarea
              aria-label="Reason for declining"
              required
              rows={4}
              minLength={DECLINE_REASON_MIN}
              maxLength={2000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <p className="muted small">
            At least {DECLINE_REASON_MIN} characters. Say why, and where they
            can get help instead if you know.
          </p>
        </>
      )}
      {action === 'reopen' && (
        <>
          <p className="muted">
            Start a new work cycle. Previous subtasks remain unchanged.
          </p>
          <label className="field">
            Reopening reason (visible to requester)
            <textarea
              aria-label="Reopening reason"
              required
              rows={4}
              maxLength={2000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        </>
      )}
    </OperationDialog>
  )
}
