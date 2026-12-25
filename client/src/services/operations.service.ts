import type { LinkedResolution } from './ticketLinks.service'
import api from './api'
import type {
  AssignmentBoard,
  Workspace,
  TicketOperations,
  SubtaskOperations,
  Subtask,
  SubtaskInput,
  SupportHistory,
} from '@/types/operations'
import type { TicketSummary, TicketStatus } from '@/types/tickets'
export const getWorkspace = async (signal?: AbortSignal) =>
  (await api.get<Workspace>('/ticket-workspace', { signal })).data
export const getTicketOperations = async (id: number, signal?: AbortSignal) =>
  (
    await api.get<TicketOperations>(`/ticket-workspace/tickets/${id}`, {
      signal,
    })
  ).data
export const getSubtaskOperations = async (id: number, signal?: AbortSignal) =>
  (
    await api.get<SubtaskOperations>(`/ticket-workspace/subtasks/${id}`, {
      signal,
    })
  ).data
export const getAssignmentBoard = async (
  id: number,
  signal?: AbortSignal,
  team?: string,
) =>
  (
    await api.get<AssignmentBoard>(
      `/ticket-workspace/tickets/${id}/assignment-board`,
      { signal, params: team ? { team } : undefined },
    )
  ).data
export const getSupportHistory = async (id: number, signal?: AbortSignal) =>
  (await api.get<SupportHistory>(`/tickets/${id}/history`, { signal })).data
export const takeTicket = async (id: number, input: { teamId?: number; reason?: string } = {}) =>
  (await api.post<TicketSummary>(`/tickets/${id}/take`, input)).data
export const assignTicket = async (
  id: number,
  teamId: number,
  agentId: number | null,
  expected: { expectedTeamId: number | null; expectedAgentId: number | null },
  reason?: string,
) =>
  (
    await api.patch<TicketSummary>(`/tickets/${id}/assignment`, {
      teamId,
      agentId,
      ...expected,
      ...(reason ? { reason } : {}),
    })
  ).data
export const transitionTicket = async (
  id: number,
  status: TicketStatus,
  resolutionSummary?: string,
  expectedStatus?: TicketStatus,
  resolveLinked?: boolean,
  extra: { message?: string; replyMessageId?: number; openSubtasksConfirmed?: boolean } = {},
) =>
  (
    await api.patch<TicketSummary & { linkedResolution?: LinkedResolution }>(`/tickets/${id}/status`, {
      status,
      ...(resolutionSummary ? { resolutionSummary } : {}),
      ...(expectedStatus ? { expectedStatus } : {}),
      ...(resolveLinked ? { resolveLinked: true } : {}),
      ...extra,
    })
  ).data
export const createSubtask = async (id: number, input: SubtaskInput) =>
  (await api.post<Subtask>(`/tickets/${id}/subtasks`, input)).data
export const updateSubtask = async (id: number, input: SubtaskInput) =>
  (await api.patch<Subtask>(`/tickets/subtasks/${id}`, input)).data
export const takeSubtask = async (id: number) =>
  (await api.post<Subtask>(`/tickets/subtasks/${id}/take`)).data
