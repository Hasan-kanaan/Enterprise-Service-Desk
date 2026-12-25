import api from './api'
import type { KnowledgeSuggestion } from '@/types/knowledgeSuggestions'

const SUGGESTION_TIMEOUT_MS = 60_000

type Response = { suggestion: KnowledgeSuggestion | null }

export const getLatestKnowledgeSuggestion = async (
  ticketId: number,
  signal?: AbortSignal,
) =>
  (
    await api.get<Response>(
      `/tickets/${ticketId}/knowledge-suggestions/latest`,
      { signal },
    )
  ).data.suggestion

export const generateKnowledgeSuggestion = async (ticketId: number) =>
  (
    await api.post<{ suggestion: KnowledgeSuggestion }>(
      `/tickets/${ticketId}/knowledge-suggestions`,
      undefined,
      { timeout: SUGGESTION_TIMEOUT_MS },
    )
  ).data.suggestion
