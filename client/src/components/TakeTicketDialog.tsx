import { useState } from 'react'
import type { TakeTicketState } from '@/hooks/useTake'
import type { NamedOption } from '@/types/tickets'
import { OperationDialog } from './OperationDialog'
import { ReasonField } from './patterns/ReasonField'

export function TakeTicketDialog({ taking, myTeams }: { taking: TakeTicketState; myTeams: NamedOption[] }) {
  const ticket = taking.asking
  if (!ticket) return null
  return <TakeQuestion key={ticket.id} taking={taking} ticket={ticket} myTeams={myTeams} />
}

function TakeQuestion({
  taking,
  ticket,
  myTeams,
}: {
  taking: TakeTicketState
  ticket: NonNullable<TakeTicketState['asking']>
  myTeams: NamedOption[]
}) {
  const [team, setTeam] = useState<number | null>(myTeams.length === 1 ? myTeams[0].id : null)
  const [reason, setReason] = useState('')
  const moves = ticket.assignedTeamId !== null
  const missing = team === null ? 'Choose a team.' : moves && !reason.trim() ? 'Say why the team changes.' : undefined
  return (
    <OperationDialog
      title="Take this ticket"
      description={`#${ticket.id} · ${ticket.title}`}
      submitLabel="Take it"
      busyLabel="Taking…"
      valid={!missing}
      missing={missing}
      onClose={taking.closeQuestion}
      onDone={taking.closeQuestion}
      submit={() => taking.answer(ticket, { teamId: team!, ...(moves ? { reason: reason.trim() } : {}) })}
    >
      {moves && (
        <p className="m-0 text-small text-muted-foreground">
          It moves from {ticket.assignedTeam?.name ?? 'its team'} to {myTeams.length === 1 ? myTeams[0].name : 'your team'}.
        </p>
      )}
      {myTeams.length > 1 && (
        <label className="field">
          Which of your teams gets it?
          <select
            aria-label="Team that gets the ticket"
            required
            value={team ?? ''}
            onChange={(event) => setTeam(Number(event.target.value) || null)}
          >
            <option value="">Choose a team</option>
            {myTeams.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
      )}
      {moves && (
        <ReasonField label="Why?" ariaLabel="Why the team changes" hint="Support staff can read this." rows={3} maxLength={2000} value={reason} onChange={setReason} />
      )}
    </OperationDialog>
  )
}
