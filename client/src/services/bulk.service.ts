import api from './api'
import type { NamedOption, TicketPriority, TicketStatus, TicketSummary } from '@/types/tickets'

export type BulkAction =
  | { action: 'status'; status: TicketStatus; resolutionSummary?: string; message?: string }
  | { action: 'priority'; priority: TicketPriority }
  | { action: 'reassign'; teamId: number; agentId: number | null; reason?: string }
export type BulkOutcome = {
  results: { id: number; ok: boolean; message?: string }[]
  succeeded: number
  failed: number
}

export const applyBulk = async (tickets: TicketSummary[], action: BulkAction) =>
  (
    await api.post<BulkOutcome>('/tickets/bulk', {
      ...action,
      tickets: tickets.map((ticket) => ({
        id: ticket.id,
        ...(action.action === 'status'
          ? { expectedStatus: ticket.status }
          : action.action === 'priority'
            ? { expectedPriority: ticket.priority }
            : { expectedTeamId: ticket.assignedTeamId, expectedAgentId: ticket.assignedAgentId }),
      })),
    })
  ).data
export const getBulkTeams = async (signal?: AbortSignal) =>
  (await api.get<{ teams: NamedOption[] }>('/tickets/bulk/teams', { signal })).data
