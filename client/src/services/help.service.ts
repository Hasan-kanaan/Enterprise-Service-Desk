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
}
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
export const getHelpVersions = async (id: number, signal?: AbortSignal) =>
  (await api.get<HelpVersionEntry[]>(`${base}/${id}/versions`, { signal })).data
export const getHelpVersion = async (id: number, versionId: number) =>
  (await api.get<HelpArticleVersion>(`${base}/${id}/versions/${versionId}`)).data
export const restoreHelpVersion = async (id: number, versionId: number) =>
  (await api.post<ManagedHelpArticle>(`${base}/${id}/versions/${versionId}/restore`)).data
