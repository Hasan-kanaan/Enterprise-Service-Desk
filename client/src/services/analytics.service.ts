import api from './api'
import type { AiAnalyticsResponse, AnalyticsResponse } from '@/types/analytics'

export async function getAnalytics(days: string, signal: AbortSignal) {
  return (
    await api.get<AnalyticsResponse>('/analytics', { params: { days }, signal })
  ).data
}

export async function getAiAnalytics(days: string, signal?: AbortSignal) {
  return (
    await api.get<AiAnalyticsResponse>('/analytics/ai', { params: { days }, signal })
  ).data
}
