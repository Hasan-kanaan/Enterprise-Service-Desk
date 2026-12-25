import api from './api'
import type { TicketPriority, TicketStatus } from '@/types/tickets'

export type SavedViewPage = 'unassigned' | 'assigned' | 'team'
export type TicketSort = 'urgent' | 'newest' | 'oldest' | 'activity' | 'quiet' | 'priority'
/** The work-list filters a saved view remembers. */
export type SavedViewFilters = {
  all?: boolean
  noAgent?: boolean
  teamId?: number
  statuses?: TicketStatus[]
  priorities?: TicketPriority[]
  categoryId?: number
  sla?: 'overdue' | 'due_soon' | 'due_today'
  rating?: 'low' | 'neutral' | 'high' | 'unrated'
  stale?: boolean
  sort?: TicketSort
  search?: string
}
export type SavedView = {
  id: number
  page: SavedViewPage
  name: string
  filters: SavedViewFilters
  updatedAt: string
}

export const listSavedViews = async (page: SavedViewPage, signal?: AbortSignal) =>
  (await api.get<SavedView[]>('/ticket-views', { params: { page }, signal })).data
export const createSavedView = async (page: SavedViewPage, name: string, filters: SavedViewFilters) =>
  (await api.post<SavedView>('/ticket-views', { page, name, filters })).data
export const updateSavedView = async (id: number, change: { name?: string; filters?: SavedViewFilters }) =>
  (await api.patch<SavedView>(`/ticket-views/${id}`, change)).data
export const deleteSavedView = async (id: number) => {
  await api.delete(`/ticket-views/${id}`)
}
