import api from './api'
import type { AiFeedback } from '@/types/ai-feedback'

const save = async (path: string, vote: AiFeedback | null) => {
  if (!vote) {
    await api.delete(path)
    return null
  }
  const body = { helpful: vote.helpful, ...(vote.reason ? { reason: vote.reason } : {}) }
  return (await api.put<AiFeedback>(path, body)).data
}

export const rateAssistantAnswer = (messageId: string, vote: AiFeedback | null) =>
  save(`/assistant/messages/${encodeURIComponent(messageId)}/feedback`, vote)
export const rateKnowledgeSuggestion = (ticketId: number, suggestionId: number, vote: AiFeedback | null) =>
  save(`/tickets/${ticketId}/knowledge-suggestions/${suggestionId}/feedback`, vote)
