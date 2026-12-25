import type { TicketSummary } from '@/types/tickets'

export function assigneeText(ticket: TicketSummary, me: number | undefined) {
  if (ticket.isCurrentCollaborator) return 'You help on it'
  if (ticket.assignedAgentId) return ticket.assignedAgentId === me ? 'You' : (ticket.assignedAgent?.displayName ?? 'An agent')
  if (ticket.assignedTeamId) return ticket.assignedTeam?.name ?? 'Team, no agent yet'
  return null
}

export const helpingText = (ticket: Pick<TicketSummary, 'helpingTeams'>) =>
  (ticket.helpingTeams ?? []).map((team) => ` + ${team.name}`).join('')

const following = ['NEW', 'ASSIGNED', 'IN_PROGRESS']

export function requesterStatus({ status, handledTogether }: Pick<TicketSummary, 'status' | 'handledTogether'>) {
  if (!handledTogether || !following.includes(status)) return status
  if (handledTogether.status === 'WAITING_FOR_EMPLOYEE') return 'IN_PROGRESS'
  return ['NEW', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED'].includes(handledTogether.status) ? handledTogether.status : status
}
