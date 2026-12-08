import { useCallback, useState } from 'react'
import { useResource } from '@/hooks/useResource'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { getAssignmentBoard } from '@/services/operations.service'
import type {
  BoardAgent,
  BoardSpecialty,
  BoardTeam,
} from '@/types/operations'
import { ErrorState } from './TicketUI'

function Specialties({ items }: { items: BoardSpecialty[] }) {
  if (items.length === 0)
    return <span className="quiet-note">No specialties listed</span>
  return (
    <ul className="specialty-chips" aria-label="Specialties">
      {items.map((item) => (
        <li
          key={item.name}
          className={item.matches ? 'specialty-chip matches' : 'specialty-chip'}
          title={item.matches ? 'Matches this ticket’s category' : undefined}
        >
          {item.matches && <span aria-hidden="true">✓ </span>}
          {item.name}
          {item.matches && <span className="sr-only"> (matches ticket)</span>}
        </li>
      ))}
    </ul>
  )
}

function workload(agent: BoardAgent) {
  const open = `${agent.openTickets} open ticket${agent.openTickets === 1 ? '' : 's'}`
  return agent.inProgressTickets > 0
    ? `${open} · ${agent.inProgressTickets} in progress`
    : open
}

export function AssignmentBoardPicker({
  ticketId,
  teamId,
  agentId,
  onSelect,
}: {
  ticketId: number
  teamId: number | null
  agentId: number | null
  onSelect: (teamId: number | null, agentId: number | null) => void
}) {
  const [teamSearch, setTeamSearch] = useState('')
  const teamQuery = useDebouncedValue(teamSearch.trim())
  const resource = useResource(
    useCallback(
      (signal: AbortSignal) => getAssignmentBoard(ticketId, signal, teamQuery),
      [ticketId, teamQuery],
    ),
  )
  const [filter, setFilter] = useState('')
  // Keep the last board on screen while a team search loads, so the search
  // box stays mounted (and focused) between keystrokes.
  const [lastBoard, setLastBoard] = useState(resource.data)
  if (resource.data && resource.data !== lastBoard) setLastBoard(resource.data)

  if (resource.error)
    return <ErrorState error={resource.error} onRetry={resource.reload} />
  const board = resource.data ?? lastBoard
  if (!board) return <p role="status">Loading teams and agents...</p>
  const selectedTeam = board.teams.find((team) => team.id === teamId) ?? null
  const needle = filter.trim().toLowerCase()

  return (
    <div className="assignment-board">
      <p className="quiet-note">
        Category <strong>{board.ticket.category}</strong>
        {board.ticket.categorySpecialties.length > 0
          ? ` needs: ${board.ticket.categorySpecialties.join(', ')}. Matching specialties are marked ✓.`
          : ' has no specialties linked, so agents are ordered by workload.'}
      </p>

      {board.canChangeTeam && (board.teamsTruncated || teamSearch) && (
        <label className="field">
          Find a team
          <input
            aria-label="Search teams by name"
            maxLength={120}
            value={teamSearch}
            onChange={(event) => setTeamSearch(event.target.value)}
            placeholder="Type part of a team name"
          />
        </label>
      )}
      {board.teamsTruncated && (
        <p className="quiet-note" role="status">
          Showing the {board.teams.length} most relevant teams (your teams and
          best specialty matches first). Search by name to find others.
        </p>
      )}

      {board.teams.length === 0 ? (
        <p className="notice warning">
          {teamQuery
            ? `No teams match “${teamQuery}”.`
            : 'No eligible teams are available.'}
        </p>
      ) : (
        <fieldset className="assignment-teams">
          <legend>Team</legend>
          {board.teams.map((team) => (
            <TeamOption
              key={team.id}
              team={team}
              selected={team.id === teamId}
              current={team.id === board.ticket.assignedTeamId}
              disabled={!board.canChangeTeam}
              onSelect={() =>
                onSelect(
                  team.id,
                  team.agents.some((agent) => agent.id === agentId)
                    ? agentId
                    : null,
                )
              }
            />
          ))}
        </fieldset>
      )}

      {selectedTeam && (
        <fieldset className="assignment-agents">
          <legend>Agent in {selectedTeam.name}</legend>
          {selectedTeam.agents.length > 8 && (
            <label className="field">
              Filter agents
              <input
                aria-label="Filter agents by name"
                maxLength={120}
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Type part of a name"
              />
            </label>
          )}
          <label className="assignment-option">
            <input
              type="radio"
              name="assignment-agent"
              value=""
              checked={agentId === null}
              onChange={() => onSelect(selectedTeam.id, null)}
            />
            <span className="assignment-option-body">
              <strong>Leave unassigned</strong>
              <span className="quiet-note">
                The team can pick it up later.
              </span>
            </span>
          </label>
          {selectedTeam.agents
            .filter((agent) =>
              needle ? agent.displayName.toLowerCase().includes(needle) : true,
            )
            .map((agent, index) => (
              <label className="assignment-option" key={agent.id}>
                <input
                  type="radio"
                  name="assignment-agent"
                  value={agent.id}
                  checked={agentId === agent.id}
                  onChange={() => onSelect(selectedTeam.id, agent.id)}
                />
                <span className="assignment-option-body">
                  <span className="assignment-option-title">
                    <strong>{agent.displayName}</strong>
                    {index === 0 && !needle && agent.matchCount > 0 && (
                      <span className="assignment-badge">Best match</span>
                    )}
                    {agent.id === board.ticket.assignedAgentId && (
                      <span className="assignment-badge muted">Current</span>
                    )}
                  </span>
                  <span className="assignment-workload">{workload(agent)}</span>
                  <Specialties items={agent.specialties} />
                </span>
              </label>
            ))}
          {selectedTeam.agents.length === 0 && (
            <p className="quiet-note">This team has no active agents.</p>
          )}
          {selectedTeam.agentsTruncated && (
            <p className="quiet-note">
              Showing the first 100 agents in this team.
            </p>
          )}
        </fieldset>
      )}
    </div>
  )
}

function TeamOption({
  team,
  selected,
  current,
  disabled,
  onSelect,
}: {
  team: BoardTeam
  selected: boolean
  current: boolean
  disabled: boolean
  onSelect: () => void
}) {
  return (
    <label
      className={`assignment-option${selected ? ' selected' : ''}`}
      aria-disabled={disabled}
    >
      <input
        type="radio"
        name="assignment-team"
        value={team.id}
        checked={selected}
        disabled={disabled}
        onChange={onSelect}
      />
      <span className="assignment-option-body">
        <span className="assignment-option-title">
          <strong>{team.name}</strong>
          <span className="quiet-note">
            {team.scope === 'GLOBAL' ? 'Global' : (team.region ?? 'Regional')}
          </span>
          {current && <span className="assignment-badge muted">Current</span>}
        </span>
        <span className="assignment-workload">
          {team.openTickets} open ticket{team.openTickets === 1 ? '' : 's'} ·{' '}
          {team.agents.length} agent{team.agents.length === 1 ? '' : 's'}
        </span>
        <Specialties items={team.specialties} />
      </span>
    </label>
  )
}
