import { useState } from 'react'
import { AssigneePicker } from './AssigneePicker'
import type { FoundPerson } from './patterns/PersonSearch'
import { Notice } from './patterns/Notice'
import { OptionalTag } from './patterns/OptionalTag'
import { OperationDialog } from './OperationDialog'
import { subtaskStatuses, type AssignmentTeam, type Subtask, type SubtaskInput } from '@/types/operations'

const REOPEN_MIN = 3
const statusText = (value: string) =>
  value === 'TODO' ? 'To do' : value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ')

export function SubtaskForm({
  ticketId,
  initial,
  teams,
  save,
  onClose,
  onDone,
  onReload,
}: {
  ticketId: number
  initial?: Subtask
  teams: AssignmentTeam[]
  save: (input: SubtaskInput) => Promise<unknown>
  onClose: () => void
  onDone: () => void
  onReload: () => void
}) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [status, setStatus] = useState(initial?.status ?? 'TODO')
  const finished = initial?.status === 'COMPLETED' || initial?.status === 'CANCELLED'
  const reopening = finished && status !== initial.status
  const [reason, setReason] = useState('')
  const [team, setTeam] = useState(initial?.assignedTeamId ?? null)
  const [agent, setAgent] = useState<FoundPerson | null>(
    initial?.assignedAgentId
      ? { id: initial.assignedAgentId, displayName: initial.assignedAgent?.displayName ?? `#${initial.assignedAgentId}` }
      : null,
  )
  const [agentTeam, setAgentTeam] = useState(initial?.assignedTeamId ?? null)
  const compatible = agent === null || team === agentTeam
  const missing = !title.trim()
    ? 'Write a title.'
    : finished && !reopening
      ? 'Choose another status to reopen it.'
      : reopening && reason.trim().length < REOPEN_MIN
        ? 'Say why you are reopening it.'
        : !compatible
          ? 'Remove the agent or pick one from this team.'
          : undefined
  return (
    <OperationDialog
      presentation="drawer"
      title={initial ? 'Update subtask' : 'Create subtask'}
      description={`Ticket #${ticketId}`}
      submitLabel={initial ? 'Save' : 'Create subtask'}
      busyLabel={initial ? 'Saving…' : 'Creating…'}
      recordName="subtask"
      onClose={onClose}
      onDone={onDone}
      onReload={onReload}
      valid={!missing}
      missing={missing}
      submit={() =>
        save({
          title: finished ? initial.title : title.trim(),
          description: finished ? initial.description : description,
          ...(initial ? { status } : {}),
          ...(reopening ? { reopenReason: reason.trim() } : {}),
          assignedTeamId: team,
          assignedAgentId: agent?.id ?? null,
        })
      }
    >
      {finished && (
        <Notice>
          This subtask is {statusText(initial.status).toLowerCase()}, so its title and description can’t change. To work on it again,
          choose another status and say why.
        </Notice>
      )}
      <label className="field">
        Title
        <input
          aria-label="Subtask title"
          required
          readOnly={finished}
          maxLength={200}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <label className="field">
        <span>Description<OptionalTag /></span>
        <textarea
          aria-label="Subtask description"
          rows={4}
          readOnly={finished}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      {initial && (
        <label className="field">
          Status
          <select aria-label="Subtask status" value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
            {subtaskStatuses.map((value) => (
              <option key={value} value={value}>{statusText(value)}</option>
            ))}
          </select>
        </label>
      )}
      {reopening && (
        <label className="field">
          Why are you reopening it?
          <textarea
            aria-label="Reason for reopening the subtask"
            required
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
      )}
      <label className="field">
        Team
        <select
          aria-label="Assignment team"
          value={team ?? ''}
          onChange={(event) => setTeam(event.target.value ? Number(event.target.value) : null)}
        >
          <option value="">No team yet</option>
          {teams.map((item) => (
            <option value={item.id} key={item.id}>{item.name}</option>
          ))}
        </select>
      </label>
      <AssigneePicker
        label="Agent"
        optional
        value={agent}
        onChange={(person) => {
          setAgent(person)
          setAgentTeam(team)
        }}
        compatible={compatible}
        incompatibleText="Not in the team you chose. Remove them or pick someone else."
        disabledText="Choose a team first."
        url={
          team === null
            ? null
            : `/ticket-workspace/${initial ? `subtasks/${initial.id}` : `tickets/${ticketId}`}/people?purpose=subtask&teamId=${team}`
        }
      />
      {initial && !finished && status === 'CANCELLED' && (
        <Notice tone="warning">Cancelling ends the work on this subtask.</Notice>
      )}
    </OperationDialog>
  )
}
