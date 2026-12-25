import api from './api'

export type WorkerStatus = 'OK' | 'RUNNING' | 'FAILING' | 'LATE' | 'STUCK' | 'WAITING' | 'DISABLED'
export type ServiceCheck = {
  configured: boolean
  invalid?: boolean
  reachable?: boolean
  latencyMs?: number
  detail?: string
}
export type BackupHealth = {
  configured: boolean
  problem: string | null
  target: string
  enabled: boolean
  timeMinute: number
  timezone: string
  keyId: string | null
  alert: boolean
  stale: boolean
  running: boolean
  nextRunAt: string | null
  lastSuccess: { id: number; finishedAt: string; sizeBytes: number; objectName: string; sha256: string } | null
  lastRun: {
    id: number
    trigger: 'SCHEDULED' | 'MANUAL' | 'TERMINAL'
    status: 'RUNNING' | 'SUCCEEDED' | 'FAILED'
    startedAt: string
    finishedAt: string | null
    error: string | null
  } | null
  lastVerify: { runId: number; objectName: string | null; verifiedAt: string; ok: boolean; message: string | null } | null
  tools: { ok: boolean; pgDump: string | null; database: string | null; message: string }
  storage: {
    retainedBytes: number
    retainedCount: number
    projectedBytes: number
    limitBytes: number
    warnBytes: number
    fitInLimit: number | null
    warning: boolean
  }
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
    knowledgeEmbeddings: {
      waiting: number
      failed: number
      /** Waiting because a usage limit was reached, with the reason. */
      delayed?: number
      delayReason?: string | null
    }
  }
  backup: BackupHealth
  services: { mail: ServiceCheck; docling: ServiceCheck; gemini: ServiceCheck; valkey: ServiceCheck }
}

/** "Back up now" (super admin, audited): starts a backup and returns at once. */
export const startBackup = async () =>
  (await api.post<{ runId: number; status: string; startedAt: string }>('/system-health/backups')).data

export const getSystemHealth = async (signal?: AbortSignal) =>
  (await api.get<SystemHealth>('/system-health', { signal })).data
