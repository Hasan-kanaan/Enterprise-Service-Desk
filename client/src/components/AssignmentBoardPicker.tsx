import { useCallback, useState } from 'react'
import { Check } from 'lucide-react'
import { useResource } from '@/hooks/useResource'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { getAssignmentBoard } from '@/services/operations.service'
import type { BoardAgent, BoardSpecialty } from '@/types/operations'
import { Badge } from '@/components/ui/badge'
import { SearchInput } from './patterns/SearchInput'
import { ErrorState } from './TicketUI'
import type { ReactNode } from 'react'

function Specialties({ items }: { items: BoardSpecialty[] }) {
  if (!items.length) return null
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1 p-0" aria-label="Specialties">
      {items.map((item) => (
        <li key={item.name}>
          <Badge tone={item.matches ? 'success' : 'neutral'} title={item.matches ? 'Matches this ticket’s category' : undefined}>
            {item.matches && <Check aria-hidden="true" />}
            {item.name}
            {item.matches && <span className="sr-only"> (matches the ticket)</span>}
          </Badge>
        </li>
      ))}
    </ul>
  )
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
const workload = (agent: BoardAgent) =>
  `${agent.isManager ? 'Manager · ' : ''}${plural(agent.openTickets, 'open ticket')}${agent.inProgressTickets ? ` · ${agent.inProgressTickets} in progress` : ''}`

function Option({
  name,
  value,
  checked,
  onSelect,
  title,
  badges,
  detail,
  children,
}: {
  name: string
  value: number | ''
  checked: boolean
  onSelect: () => void
  title: string
  badges?: ReactNode
  detail?: ReactNode
  children?: ReactNode
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-input px-3.5 py-3 has-checked:border-primary has-checked:bg-primary-soft has-focus-visible:ring-2 has-focus-visible:ring-ring">
      <input type="radio" className="mt-0.5 size-4 shrink-0 accent-primary" name={name} value={value} checked={checked} onChange={onSelect} />
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex flex-wrap items-center gap-2 text-label text-foreground [overflow-wrap:anywhere]">
          {title}
          {badges}
        </span>
        {detail && <span className="text-caption text-muted-foreground">{detail}</span>}
        {children}
      </span>
    </label>
  )
}

export type AssignmentChoice = { teamName: string | null; agentName: string | null }

export function AssignmentBoardPicker({
  ticketId,
  teamId,
  agentId,
  onSelect,
}: {
  ticketId: number
  teamId: number | null
  agentId: number | null
  onSelect: (teamId: number | null, agentId: number | null, names: AssignmentChoice) => void
}) {
  const [teamSearch, setTeamSearch] = useState('')
  const teamQuery = useDebouncedValue(teamSearch.trim())
  const resource = useResource(
    useCallback((signal: AbortSignal) => getAssignmentBoard(ticketId, signal, teamQuery), [ticketId, teamQuery]),
  )
  const [filter, setFilter] = useState('')
  const [lastBoard, setLastBoard] = useState(resource.data)
  if (resource.data && resource.data !== lastBoard) setLastBoard(resource.data)

  if (resource.error) return <ErrorState error={resource.error} onRetry={resource.reload} />
  const board = resource.data ?? lastBoard
  if (!board) return <p role="status" className="m-0 text-small text-muted-foreground">Loading teams and agents…</p>
  const selectedTeam = board.teams.find((team) => team.id === teamId) ?? null
  const needle = filter.trim().toLowerCase()
  const agents = (selectedTeam?.agents ?? []).filter((agent) => !needle || agent.displayName.toLowerCase().includes(needle))
  return (
    <div className="assignment-board grid gap-4">
      <p className="m-0 text-small text-muted-foreground">
        <strong className="font-medium text-foreground">{board.ticket.category}</strong>
        {board.ticket.categorySpecialties.length
          ? ` needs ${board.ticket.categorySpecialties.join(', ')}. Matching specialties are green.`
          : ' has no specialties linked, so people are ordered by open tickets.'}
      </p>
      <div className="grid min-w-0 items-start gap-5 sm:grid-cols-2">
        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-2 p-0 text-label">Team</legend>
          {(board.teamsTruncated || teamSearch) && (
            <SearchInput
              aria-label="Search teams by name"
              placeholder="Search teams"
              maxLength={120}
              value={teamSearch}
              onChange={(event) => setTeamSearch(event.target.value)}
            />
          )}
          {board.teamsTruncated && (
            <p className="m-0 text-caption text-muted-foreground" role="status">
              Showing the {board.teams.length} most relevant teams. Search to find others.
            </p>
          )}
          {board.teams.map((team) => (
            <Option
              key={team.id}
              name="assignment-team"
              value={team.id}
              checked={team.id === teamId}
              title={team.name}
              badges={team.id === board.ticket.assignedTeamId && <Badge>Current</Badge>}
              detail={`${team.scope === 'GLOBAL' ? 'Global' : (team.region ?? 'Regional')} · ${plural(team.openTickets, 'open ticket')} · ${team.agents.length === 1 ? '1 person' : `${team.agents.length} people`}`}
              onSelect={() => {
                const kept = team.agents.find((agent) => agent.id === agentId)
                onSelect(team.id, kept?.id ?? null, { teamName: team.name, agentName: kept?.displayName ?? null })
              }}
            >
              <Specialties items={team.specialties} />
            </Option>
          ))}
          {!board.teams.length && (
            <p className="m-0 text-small text-muted-foreground">
              {teamQuery ? `No teams match “${teamQuery}”.` : 'There are no teams yet.'}
            </p>
          )}
        </fieldset>
        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-2 p-0 text-label">{selectedTeam ? `Agent in ${selectedTeam.name}` : 'Agent'}</legend>
          {!selectedTeam ? (
            <p className="m-0 text-small text-muted-foreground">Choose a team to see its people.</p>
          ) : (
            <>
              {selectedTeam.agents.length > 8 && (
                <SearchInput
                  aria-label="Filter agents by name"
                  placeholder="Search agents"
                  maxLength={120}
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                />
              )}
              <Option
                name="assignment-agent"
                value=""
                checked={agentId === null}
                title="No agent yet"
                detail="Someone in the team can pick it up later."
                onSelect={() => onSelect(selectedTeam.id, null, { teamName: selectedTeam.name, agentName: null })}
              />
              {agents.map((agent, index) => (
                <Option
                  key={agent.id}
                  name="assignment-agent"
                  value={agent.id}
                  checked={agentId === agent.id}
                  title={agent.displayName}
                  badges={
                    <>
                      {index === 0 && !needle && agent.matchCount > 0 && <Badge tone="success">Best match</Badge>}
                      {agent.id === board.ticket.assignedAgentId && <Badge>Current</Badge>}
                    </>
                  }
                  detail={workload(agent)}
                  onSelect={() => onSelect(selectedTeam.id, agent.id, { teamName: selectedTeam.name, agentName: agent.displayName })}
                >
                  <Specialties items={agent.specialties} />
                </Option>
              ))}
              {!selectedTeam.agents.length && <p className="m-0 text-small text-muted-foreground">Nobody is in this team yet.</p>}
              {!!selectedTeam.agents.length && !agents.length && <p className="m-0 text-small text-muted-foreground">No one matches “{filter.trim()}”.</p>}
              {selectedTeam.agentsTruncated && <p className="m-0 text-caption text-muted-foreground">Showing the first 100 people.</p>}
            </>
          )}
        </fieldset>
      </div>
    </div>
  )
}
