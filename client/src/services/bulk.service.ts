import api from './api'
import type { NamedOption, TicketPriority, TicketStatus, TicketSummary } from '@/types/tickets'

export type BulkAction =
  | { action: 'status'; status: TicketStatus; resolutionSummary?: string }
  | { action: 'priority'; priority: TicketPriority }
  | { action: 'reassign'; teamId?: number; agentId: number | null }
export type BulkOutcome = {
  results: { id: number; ok: boolean; message?: string }[]
  succeeded: number
  failed: number
}

export const applyBulk = async (tickets: TicketSummary[], action: BulkAction) =>
  (
    await api.post<BulkOutcome>('/tickets/bulk', {
      ...action,
      // Each ticket is checked against the version on screen.
      tickets: tickets.map((ticket) => ({ id: ticket.id, expectedUpdatedAt: ticket.updatedAt })),
    })
  ).data
export const getBulkTeams = async (signal?: AbortSignal) =>
  (await api.get<{ canChangeTeam: boolean; teams: NamedOption[] }>('/tickets/bulk/teams', { signal })).data
