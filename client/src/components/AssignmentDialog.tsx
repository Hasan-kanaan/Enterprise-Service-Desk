import { useState } from 'react'
import { assignTicket } from '@/services/operations.service'
import type { NamedOption } from '@/types/tickets'
import { AssignmentBoardPicker, type AssignmentChoice } from './AssignmentBoardPicker'
import { OperationDialog } from './OperationDialog'
import { Notice } from './patterns/Notice'
import { ReasonField } from './patterns/ReasonField'

const showReason = (element: HTMLDivElement | null) =>
  element?.scrollIntoView({
    block: 'nearest',
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  })

export type AssignableTicket = {
  id: number
  title: string
  assignedTeamId: number | null
  assignedAgentId: number | null
  assignedTeam?: NamedOption | null
  assignedAgent?: { displayName: string } | null
}

export function AssignmentDialog({
  ticket,
  onClose,
  onDone,
  onReload,
}: {
  ticket: AssignableTicket
  onClose: () => void
  onDone: () => void
  onReload: () => void
}) {
  const [opened] = useState(ticket)
  const [team, setTeam] = useState(ticket.assignedTeamId)
  const [agent, setAgent] = useState(ticket.assignedAgentId)
  const [names, setNames] = useState<AssignmentChoice>({
    teamName: ticket.assignedTeam?.name ?? null,
    agentName: ticket.assignedAgent?.displayName ?? null,
  })
  const [reason, setReason] = useState('')
  const moves = opened.assignedTeamId !== null && team !== opened.assignedTeamId
  const losesAgent = opened.assignedAgentId !== null && agent !== opened.assignedAgentId
  const same = team === opened.assignedTeamId && agent === opened.assignedAgentId
  const missing =
    team === null
      ? 'Choose a team.'
      : same
        ? 'Choose another team or agent.'
        : moves && !reason.trim()
          ? 'Say why the team changes.'
          : undefined
  const target = same ? null : (names.agentName ?? names.teamName)
  return (
    <OperationDialog
      size="large"
      title={opened.assignedTeamId === null ? 'Assign ticket' : 'Change team or agent'}
      description={`#${ticket.id} · ${ticket.title}`}
      submitLabel={target ? `Assign to ${target}` : 'Assign'}
      busyLabel="Assigning…"
      valid={!missing}
      missing={missing}
      onClose={onClose}
      onReload={onReload}
      onDone={onDone}
      submit={() =>
        assignTicket(
          ticket.id,
          team!,
          agent,
          { expectedTeamId: opened.assignedTeamId, expectedAgentId: opened.assignedAgentId },
          moves ? reason.trim() : undefined,
        )
      }
    >
      <AssignmentBoardPicker
        ticketId={ticket.id}
        teamId={team}
        agentId={agent}
        onSelect={(teamId, agentId, chosen) => {
          setTeam(teamId)
          setAgent(agentId)
          setNames(chosen)
        }}
      />
      {moves && (
        <div ref={showReason} className="assignment-move mt-5 grid scroll-mb-28 gap-3">
          <Notice>
            {losesAgent
              ? `${opened.assignedAgent?.displayName ?? 'The agent'} is no longer the agent, and the new team is told.`
              : 'The new team is told.'}
          </Notice>
          <ReasonField label="Why?" ariaLabel="Why the team changes" hint="Support staff can read this." rows={2} maxLength={2000} value={reason} onChange={setReason} />
        </div>
      )}
    </OperationDialog>
  )
}
