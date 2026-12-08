import api from './api'
import type { TicketSummary } from '@/types/tickets'

export type HomeSection = { count: number; items: TicketSummary[] }
export type WorkHome = {
  open: number
  /** Managers only: unowned new tickets. */
  intake: number | null
  overdue: HomeSection
  dueToday: HomeSection
  waiting: HomeSection
  recent: HomeSection
  rating: { days: number; count: number; average: number | null }
}

export const getWorkHome = async (signal?: AbortSignal) =>
  (await api.get<WorkHome>('/ticket-workspace/home', { signal })).data
