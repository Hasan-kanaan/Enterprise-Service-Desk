import { isAxiosError } from 'axios'
import type { OpenSubtask } from '@/types/operations'

export function openSubtasksOf(failure: unknown): OpenSubtask[] | null {
  if (!isAxiosError(failure) || failure.response?.status !== 409) return null
  const body = failure.response.data as { code?: string; subtasks?: OpenSubtask[] }
  return body.code === 'OPEN_SUBTASKS' && body.subtasks?.length ? body.subtasks : null
}
