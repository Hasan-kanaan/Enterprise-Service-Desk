import api from './api'
import type {
  AssistantConversation,
  AssistantConversationSummary,
  AssistantDraftConfirmation,
  AssistantSendResult,
} from '@/types/assistant'

const REPLY_TIMEOUT_MS = 90_000

export const listAssistantConversations = async (signal?: AbortSignal) =>
  (await api.get<AssistantConversationSummary[]>('/assistant/conversations', { signal })).data
export const createAssistantConversation = async () =>
  (await api.post<AssistantConversationSummary>('/assistant/conversations')).data
export const getAssistantConversation = async (id: string, signal?: AbortSignal) =>
  (await api.get<AssistantConversation>(`/assistant/conversations/${encodeURIComponent(id)}`, { signal })).data
export const deleteAssistantConversation = async (id: string) => {
  await api.delete(`/assistant/conversations/${encodeURIComponent(id)}`)
}
export const sendAssistantMessage = async (id: string, text: string, clientMessageId: string) =>
  (
    await api.post<AssistantSendResult>(
      `/assistant/conversations/${encodeURIComponent(id)}/messages`,
      { text, clientMessageId },
      { timeout: REPLY_TIMEOUT_MS },
    )
  ).data
export const confirmAssistantDraft = async (id: string, input: AssistantDraftConfirmation) =>
  (await api.post<{ ticketId: number }>(`/assistant/drafts/${encodeURIComponent(id)}/confirm`, input)).data
export const sendAssistantReply = async (id: string, text: string) =>
  (await api.post<{ ticketId: number }>(`/assistant/drafts/${encodeURIComponent(id)}/send`, { text })).data
export const discardAssistantDraft = async (id: string) => {
  await api.post(`/assistant/drafts/${encodeURIComponent(id)}/discard`)
}
