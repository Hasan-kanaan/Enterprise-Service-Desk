import api from './api'

export type WorkerStatus = 'OK' | 'RUNNING' | 'FAILING' | 'LATE' | 'STUCK' | 'WAITING' | 'DISABLED'
export type ServiceCheck = {
  configured: boolean
  invalid?: boolean
  reachable?: boolean
  latencyMs?: number
  detail?: string
}
export type SystemHealth = {
  checkedAt: string
  server: { startedAt: string; uptimeSeconds: number; nodeVersion: string; memoryMb: number }
  database: { ok: boolean; latencyMs: number }
  workers: {
    name: string
    label: string
    everyMs: number
    status: WorkerStatus
    lastStartedAt: string | null
    lastSuccessAt: string | null
    lastFailureAt: string | null
    lastError: string | null
    consecutiveFailures: number
    lastDurationMs: number | null
  }[]
  queues: {
    emails: { waiting: number; failed: number; sentLast24h: number }
    invitations: { waiting: number; failed: number }
    helpEmbeddings: { waiting: number }
    documentProcessing: { waiting: number; processing: number; failed: number }
    knowledgeEmbeddings: { waiting: number; failed: number }
  }
  services: { mail: ServiceCheck; docling: ServiceCheck; gemini: ServiceCheck }
}

export const getSystemHealth = async (signal?: AbortSignal) =>
  (await api.get<SystemHealth>('/system-health', { signal })).data
