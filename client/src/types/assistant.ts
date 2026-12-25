import type { AiFeedback } from './ai-feedback'

export type AssistantConversationSummary = {
  id: string
  title: string | null
  createdAt: string
  lastMessageAt: string
}

export type AssistantShownTicket = { id: number; title: string | null; status: string; own?: boolean }

export type AssistantToolDisplay =
  | { kind: 'articles'; articles: { id: number; title: string }[]; documents?: { id: number; title: string }[] }
  | { kind: 'tickets'; tickets: AssistantShownTicket[] }
  | { kind: 'ticket'; ticket: AssistantShownTicket | null }
  | { kind: 'chats'; chatIds: string[] }
  | { kind: 'categories' }
  | { kind: 'draft'; draftId: string }
  | { kind: 'draft_refused' }
  | { kind: 'created'; ticket: { id: number; title: string | null } }
  | { kind: 'error'; code?: AssistantReplyError['code'] }

export type AssistantMessage = {
  id: string
  role: 'USER' | 'ASSISTANT' | 'TOOL'
  content: string
  toolName: string | null
  toolResult: AssistantToolDisplay | null
  clientMessageId?: string | null
  canRate: boolean
  feedback: AiFeedback | null
  createdAt: string
}

export type AssistantDraftPayload = {
  title: string
  description: string
  categoryId: number
  categoryName: string
  formVersionId: number | null
  formAnswers: Record<string, string | number | boolean>
  allRegions: boolean
  affectedRegionIds: number[]
  allDepartments: boolean
  affectedDepartmentIds: number[]
  pickRegions?: boolean
  pickDepartments?: boolean
}

export type AssistantRequestDraft = {
  id: string
  kind?: 'REQUEST'
  status: 'PROPOSED' | 'CREATED' | 'DISCARDED'
  payload: AssistantDraftPayload
  ticketId: number | null
  createdAt: string
}

export type AssistantReplyDraft = {
  id: string
  kind: 'REPLY'
  status: 'PROPOSED' | 'SENT' | 'DISCARDED'
  payload: { ticketId: number; title: string; text: string }
  ticketId: number | null
  createdAt: string
}

export type AssistantDraft = AssistantRequestDraft | AssistantReplyDraft

export type AssistantConversation = AssistantConversationSummary & {
  messages: AssistantMessage[]
  drafts: AssistantDraft[]
}

export type AssistantReplyError = { code: 'LIMIT' | 'WAIT' | 'BUSY' | 'UNAVAILABLE'; retryAfter?: number }

export type AssistantSendResult = AssistantConversation & { error?: AssistantReplyError }

export type AssistantDraftConfirmation = {
  title?: string
  description?: string
  categoryId?: number
  formVersionId?: number | null
  formAnswers?: Record<string, string | number | boolean>
  allRegions?: boolean
  affectedRegionIds?: number[]
  allDepartments?: boolean
  affectedDepartmentIds?: number[]
}
