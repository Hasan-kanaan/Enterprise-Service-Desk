import api from './api'
import type { TicketStatus } from '@/types/tickets'

export type LinkKind = 'RELATED' | 'CAUSED_BY' | 'CAUSES'
export type TicketLink = {
  id: number
  kind: LinkKind
  /** Title and status only when the viewer may open the other ticket. */
  ticket: { id: number; title?: string; status?: TicketStatus }
  canRemove: boolean
  createdAt: string
}
export type TicketLinks = {
  links: TicketLink[]
  canLink: boolean
  incident: { affected: number; resolvable: number } | null
}
export type LinkedResolution = {
  resolved: number[]
  skipped: { id: number; message: string }[]
}

export const getTicketLinks = async (ticketId: number, signal?: AbortSignal) =>
  (await api.get<TicketLinks>(`/tickets/${ticketId}/links`, { signal })).data
export const createTicketLink = async (ticketId: number, kind: LinkKind, otherTicketId: number) =>
  (await api.post<{ id: number }>(`/tickets/${ticketId}/links`, { kind, otherTicketId })).data
export const removeTicketLink = async (ticketId: number, linkId: number) => {
  await api.delete(`/tickets/${ticketId}/links/${linkId}`)
}
export const mergeTicket = async (ticketId: number, intoTicketId: number, openSubtasksConfirmed = false) => {
  await api.post(`/tickets/${ticketId}/merge`, { intoTicketId, ...(openSubtasksConfirmed ? { openSubtasksConfirmed } : {}) })
}
export const undoMerge = async (ticketId: number) => {
  await api.delete(`/tickets/${ticketId}/merge`)
}
