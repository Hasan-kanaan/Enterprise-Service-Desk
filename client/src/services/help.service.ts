import api from './api'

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

/** Published articles matching a title or body search, for attaching to a reply. */
export const searchPublishedArticles = async (search: string, signal?: AbortSignal) =>
  (await api.get<{ items: HelpArticleSummary[] }>(base, {
    params: { status: 'PUBLISHED', search: search.trim() || undefined, limit: 8 },
    signal,
  })).data.items
/** The line an attached article adds to a reply; message text turns `/help/N` into a link. */
export const articleReference = (article: Pick<HelpArticleSummary, 'id' | 'title'>) =>
  `Help article: ${article.title} /help/${article.id}`

export type HelpSuggestion = {
  id: number
  title: string
  excerpt: string
  matchedBy: 'keyword' | 'meaning' | 'both'
}
export type HelpSuggestions = { mode: 'HYBRID' | 'KEYWORD'; articles: HelpSuggestion[] }
/** Matches the server: shorter text gets no suggestions and costs no request. */
export const HELP_SUGGESTION_MIN_CHARS = 20
export const normalizeSuggestionText = (text: string) =>
  text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 2000)

const suggestionCache = new Map<string, HelpSuggestions>()
/** Articles that might answer the typed text; repeated text is answered from memory. */
export async function suggestHelpArticles(text: string, signal?: AbortSignal) {
  const key = normalizeSuggestionText(text)
  const cached = suggestionCache.get(key)
  if (cached) return cached
  const result = (await api.post<HelpSuggestions>('/help/suggestions', { text: key }, { signal })).data
  if (suggestionCache.size >= 50) suggestionCache.delete(suggestionCache.keys().next().value!)
  suggestionCache.set(key, result)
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
