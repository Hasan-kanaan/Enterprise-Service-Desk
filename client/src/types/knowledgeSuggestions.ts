import type { AiFeedback } from './ai-feedback'

export type KnowledgeSuggestionBasis = 'KNOWLEDGE' | 'MIXED' | 'GENERAL'
export type KnowledgeCitation = {
  number: number
  /** Set when the source is a published help article instead of a document. */
  helpArticleId?: number
  documentId?: number
  versionId: number
  chunkId: number
  documentTitle: string
  sectionPath: string[]
  pageStart: number | null
  pageEnd: number | null
  excerpt: string
}
export type KnowledgePoint = { text: string; sources: number[] }
export type KnowledgeSuggestion = {
  id: number
  ticketId: number
  basis: KnowledgeSuggestionBasis
  summary: string
  points: KnowledgePoint[]
  citations: KnowledgeCitation[]
  requestedBy: { id: number; displayName: string } | null
  createdAt: string
  myFeedback: AiFeedback | null
}
