import type { KeywordOnlyReason } from '@/lib/keyword-only'
import type { ArticleStage } from './articleRequests.service'
import type { TicketStatus } from '@/types/tickets'
import api from './api'
import { onSessionCleared } from '@/lib/session-cache'

export type HelpArticleStatus = 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED' | 'ARCHIVED'
export type Person = { id: number; displayName: string }
export type HelpArticleSummary = {
  id: number
  title: string
  categoryId: number | null
  publishedAt: string | null
  updatedAt: string
  status?: HelpArticleStatus
  live?: boolean
  author?: Person
  feedback?: HelpFeedbackCounts
}
export type HelpFeedbackCounts = { helpful: number; notHelpful: number }
export type HelpArticleVersion = {
  id: number
  versionNumber: number
  title: string
  body: string
  createdAt: string
  createdBy: Person
}
/** What a reader (employee, admin) gets. */
export type PublishedHelpArticle = {
  id: number
  title: string
  body: string
  categoryId: number | null
  publishedAt: string
  updatedAt: string
  myFeedback: boolean | null
}
/** What support staff get. */
export type ManagedHelpArticle = {
  id: number
  status: HelpArticleStatus
  live: boolean
  categoryId: number | null
  sourceTicketId: number | null
  reviewNote: string | null
  author: Person
  submittedAt: string | null
  submittedBy: Person | null
  publishedAt: string | null
  publishedBy: Person | null
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  current: HelpArticleVersion
  published: HelpArticleVersion | null
  canPublish: boolean
  myFeedback: boolean | null
  feedback: HelpFeedbackCounts
  ticketRequest: {
    id: number
    ticketId: number
    ticketStatus: TicketStatus
    stage: ArticleStage
    reason: string | null
    writer: Person | null
    rating?: number | null
  } | null
}
export type HelpArticle = PublishedHelpArticle | ManagedHelpArticle
export const isManaged = (a: HelpArticle): a is ManagedHelpArticle => 'status' in a

export type HelpVersionEntry = {
  id: number
  versionNumber: number
  title: string
  createdAt: string
  createdBy: Person
  current: boolean
  published: boolean
}
export type HelpArticleInput = {
  title: string
  body: string
  categoryId: number | null
}

export const helpStatusLabels: Record<HelpArticleStatus, string> = {
  DRAFT: 'Draft',
  IN_REVIEW: 'In review',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
}

const base = '/help/articles'
export const getHelpArticle = async (id: number, signal?: AbortSignal) =>
  (await api.get<HelpArticle>(`${base}/${id}`, { signal })).data
export const createHelpArticle = async (input: HelpArticleInput & { sourceTicketId?: number | null }) =>
  (await api.post<ManagedHelpArticle>(base, input)).data
export const updateHelpArticle = async (id: number, input: HelpArticleInput, expectedVersionId: number) =>
  (await api.put<ManagedHelpArticle>(`${base}/${id}`, { ...input, expectedVersionId })).data
export type HelpAction = 'submit' | 'publish' | 'archive' | 'restore'
export const runHelpAction = async (id: number, action: HelpAction) =>
  (await api.post<ManagedHelpArticle>(`${base}/${id}/${action}`)).data
export const requestHelpChanges = async (id: number, note: string) =>
  (await api.post<ManagedHelpArticle>(`${base}/${id}/request-changes`, { note })).data
export const sendHelpFeedback = async (id: number, helpful: boolean, fromSuggestion = false) =>
  (await api.put<{ helpful: boolean }>(`${base}/${id}/feedback`, { helpful, ...(fromSuggestion ? { fromSuggestion } : {}) })).data
export const helpfulShare = ({ helpful, notHelpful }: HelpFeedbackCounts) =>
  helpful + notHelpful ? Math.round((helpful / (helpful + notHelpful)) * 100) : null
export const getHelpVersions = async (id: number, signal?: AbortSignal) =>
  (await api.get<HelpVersionEntry[]>(`${base}/${id}/versions`, { signal })).data
export const getHelpVersion = async (id: number, versionId: number) =>
  (await api.get<HelpArticleVersion>(`${base}/${id}/versions/${versionId}`)).data
export const restoreHelpVersion = async (id: number, versionId: number) =>
  (await api.post<ManagedHelpArticle>(`${base}/${id}/versions/${versionId}/restore`)).data

export type MissingArticle = {
  id: number
  question: string
  people: number
  lastAskedAt: string
  answeredBy: { id: number; title: string } | null
}
export type UnsourcedTicket = {
  ticketId: number
  title: string
  category: string
  at: string
  noSource: boolean
}
export const MISSING_ARTICLES = '/help/missing-articles'
export const UNSOURCED_TICKETS = '/help/unsourced-tickets'
export const setQuestionDismissed = async (list: string, id: number, dismissed: boolean) => {
  await api.post(`${list}/${id}/${dismissed ? 'dismiss' : 'restore'}`)
}
async function everyRow<T>(list: string, days: string, key: (row: T) => number) {
  const rows = new Map<number, T>()
  for (let page = 1; ; page++) {
    const { data } = await api.get<{ items: T[]; total: number; pageSize: number }>(list, { params: { days, page, pageSize: 100 } })
    data.items.forEach((row) => rows.set(key(row), row))
    if (!data.items.length || page * data.pageSize >= data.total) return [...rows.values()]
  }
}
export async function getUnansweredQuestions(days: string) {
  const [questions, tickets] = await Promise.all([
    everyRow<MissingArticle>(MISSING_ARTICLES, days, ({ id }) => id),
    everyRow<UnsourcedTicket>(UNSOURCED_TICKETS, days, ({ ticketId }) => ticketId),
  ])
  return { questions, tickets }
}

export type PickedArticle = Pick<HelpArticleSummary, 'id' | 'title'>
export const searchPublishedArticles = async (search: string, signal?: AbortSignal) => {
  const text = search.trim()
  const { data } = text
    ? await api.get<{ items: PickedArticle[] }>(`${base}/search`, { params: { q: text }, signal })
    : await api.get<{ items: PickedArticle[] }>(base, { params: { status: 'PUBLISHED', limit: 8 }, signal })
  return data.items
}
/** The line an attached article adds to a reply; message text turns `/help/N` into a link. */
export const articleReference = (article: Pick<HelpArticleSummary, 'id' | 'title'>) =>
  `Help article: ${article.title} /help/${article.id}`

export type HelpSuggestion = {
  id: number
  title: string
  excerpt: string
  matchedBy: 'keyword' | 'meaning' | 'both'
}
export type HelpSuggestions = {
  mode: 'HYBRID' | 'KEYWORD'
  keywordOnlyReason: KeywordOnlyReason | null
  articles: HelpSuggestion[]
}
/** Matches the server: shorter text gets no suggestions and costs no request. */
export const HELP_SUGGESTION_MIN_CHARS = 20
export const normalizeSuggestionText = (text: string) =>
  text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 2000)

let suggestionCache = new Map<string, HelpSuggestions>()
onSessionCleared(() => {
  suggestionCache = new Map()
})
/** Articles that might answer the typed text; repeated text is answered from memory. */
export async function suggestHelpArticles(text: string, signal?: AbortSignal) {
  const key = normalizeSuggestionText(text)
  const cache = suggestionCache
  const cached = cache.get(key)
  if (cached) return cached
  const result = (await api.post<HelpSuggestions>('/help/suggestions', { text: key }, { signal })).data
  if (cache.size >= 50) cache.delete(cache.keys().next().value!)
  cache.set(key, result)
  return result
}

export type OpenSource = 'suggestion' | 'other'
/** Counts an open once per tab session, so reloads don't inflate it. */
export async function recordHelpOpen(id: number, source: OpenSource) {
  const key = `help-opened:${id}:${source}`
  try {
    if (sessionStorage.getItem(key)) return
    sessionStorage.setItem(key, '1')
  } catch {
    // Storage unavailable: count anyway.
  }
  await api.post(`${base}/${id}/opened`, { source })
}
export const recordHelpSolved = async (id: number) => {
  await api.post(`${base}/${id}/solved`)
}
/** Tells an open "new ticket" tab that an article solved the problem. */
export const HELP_SOLVED_CHANNEL = 'help-solved'
