import api from './api'
import type { HelpArticleInput, ManagedHelpArticle, Person } from './help.service'

export type ArticleStage = 'WRITING' | 'NEEDS_PERSON' | 'IN_REVIEW' | 'PUBLISHED' | 'NOT_USEFUL' | 'REJECTED' | 'ARCHIVED' | 'ENDED'
export type ArticleRequest = {
  id: number
  ticketId: number
  ticketTitle: string
  stage: ArticleStage
  writer: Person | null
  requestedBy: Person | null
  decidedBy: Person | null
  decidedAt: string | null
  createdAt: string
  note: string | null
  reason: string | null
  reviewNote: string | null
  article: { id: number; title: string } | null
  mine: boolean
}
export type TicketArticleState = {
  canWrite: boolean
  canAsk: boolean
  canAssign: boolean
  article: { id: number; title: string } | null
  request: ArticleRequest | null
}
export type ArticleWriter = Person & { jobTitle: string | null; suggested: 'RESOLVED_IT' | 'HAS_THE_TICKET' | null }

const base = '/help/article-requests'
export const getTicketArticle = async (ticketId: number, signal?: AbortSignal) =>
  (await api.get<TicketArticleState>(`${base}/tickets/${ticketId}`, { signal })).data
export const getArticleWriters = async (ticketId: number, signal?: AbortSignal) =>
  (await api.get<{ items: ArticleWriter[] }>(`${base}/tickets/${ticketId}/people`, { signal })).data.items
export const getArticlesToWrite = async (signal?: AbortSignal) =>
  (await api.get<{ items: ArticleRequest[]; total: number }>(`${base}/mine`, { signal })).data
export const askForArticle = async (input: { ticketId: number; writerId: number; note?: string }) =>
  (await api.post<TicketArticleState>(base, input)).data
export const chooseArticleWriter = async (id: number, action: 'assign' | 'pass-on', writerId: number) =>
  (await api.post<TicketArticleState>(`${base}/${id}/${action}`, { writerId })).data
export const callArticleNotUseful = async (id: number, reason: string) =>
  (await api.post<TicketArticleState>(`${base}/${id}/not-useful`, { reason })).data
export const improveArticle = async (input: HelpArticleInput & { ticketId: number; articleId: number; expectedVersionId: number }) =>
  (await api.post<ManagedHelpArticle>(`${base}/improve`, input)).data
export const rejectArticle = async (articleId: number, reason: string) =>
  (await api.post<ManagedHelpArticle>(`/help/articles/${articleId}/reject`, { reason })).data
export const getContactDetails = async (articleId: number) =>
  (await api.get<{ found: string[] }>(`/help/articles/${articleId}/contact-details`)).data.found
