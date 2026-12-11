import { postWithAttachments } from './attachments.service'
import api, { getApiErrorMessage } from '@/services/api'
import type {
  DeclineCategory,
  TicketDetail,
  TicketHistory,
  TicketInput,
  TicketOptions,
  TicketSummary,
} from '@/types/tickets'

export const getRequesterSummary = async (signal?: AbortSignal) =>
  (await api.get<{ counts: number[] }>('/tickets/summary', { signal, params: { queue: 'requests' } })).data
export const getTicket = async (id: number, signal?: AbortSignal) =>
  (await api.get<TicketDetail>(`/tickets/${id}`, { signal })).data
export const getTicketHistory = async (id: number, signal?: AbortSignal) =>
  (await api.get<TicketHistory>(`/tickets/${id}/history`, { signal })).data
export const getTicketOptions = async (signal?: AbortSignal) =>
  (await api.get<TicketOptions>('/ticket-options', { signal })).data
export const createTicket = async (input: TicketInput, clientRequestId: string, files: File[] = []) =>
  (await postWithAttachments<TicketSummary>('/tickets', { ...input, clientRequestId }, files)).data
export const updateTicket = async (id: number, input: Partial<TicketInput> & { expectedUpdatedAt?: string }) =>
  (await api.patch<TicketSummary>(`/tickets/${id}`, input)).data
export const cancelTicket = async (id: number) =>
  (await api.post<TicketSummary>(`/tickets/${id}/cancel`)).data
export const closeTicket = async (id: number) =>
  (
    await api.patch<TicketSummary>(`/tickets/${id}/status`, {
      status: 'CLOSED',
    })
  ).data
export const reopenTicket = async (
  id: number,
  reason: string,
  returnToIntake = false,
) =>
  (
    await api.post<TicketSummary>(`/tickets/${id}/reopen`, {
      reason,
      ...(returnToIntake ? { returnToIntake: true } : {}),
    })
  ).data
/**
 * Reopens a ticket that closed because the requester didn't reply, and posts
 * their reply in the new cycle.
 */
export async function declineTicket(
  id: number,
  category: DeclineCategory,
  reason: string,
  expectedUpdatedAt?: string,
) {
  const { data } = await api.post<TicketDetail>(`/tickets/${id}/decline`, {
    category,
    reason,
    expectedUpdatedAt,
  })
  return data
}

export async function replyToReopen(id: number, content: string) {
  const reason = 'Replied after the ticket closed with no response'
  try {
    await reopenTicket(id, reason)
  } catch (error) {
    if (!getApiErrorMessage(error, '').includes('returnToIntake')) throw error
    await reopenTicket(id, reason, true)
  }
  const ticket = await getTicket(id)
  await api.post(`/tickets/${id}/messages`, {
    content,
    expectedCycleId: ticket.currentCycle?.id,
    clientRequestId: crypto.randomUUID(),
  })
}
export type TicketRating = {
  canRate: boolean
  /** False for staff who only read the ticket: ratings are for its owners. */
  visible?: boolean
  rating: {
    score: number
    comment: string | null
    createdAt: string
    updatedAt: string
  } | null
}
export const getTicketRating = async (id: number, signal?: AbortSignal) =>
  (await api.get<TicketRating>(`/tickets/${id}/rating`, { signal })).data
export const rateTicket = async (
  id: number,
  score: number,
  comment: string,
) => (await api.put<TicketRating>(`/tickets/${id}/rating`, { score, comment })).data
