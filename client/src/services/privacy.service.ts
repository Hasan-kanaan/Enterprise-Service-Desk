import api from './api'

export type RetentionPeriods = {
  anonymizeAfterDays: number
  deleteAnonymizedAfterDays: number | null
  attachmentDays: number
  auditSecurityDays: number
  auditBusinessDays: number
  autoEraseInactiveAfterDays: number | null
}
export type RetentionField = keyof RetentionPeriods
export type PendingChange = { value: number | null; effectiveAt: string }
export type RetentionSettings = {
  periods: RetentionPeriods
  pending: Partial<Record<RetentionField, PendingChange>>
  minimums: Record<RetentionField, number>
  fixed: Record<string, number>
  shorteningDelayDays: number
  lastRunAt: string | null
  updatedAt: string | null
}
export type RetentionPreview = {
  on: string
  ticketsAnonymized: number
  ticketsDeleted: number
  attachmentsRemoved: number
}

export const getRetention = async (signal?: AbortSignal) =>
  (await api.get<RetentionSettings>('/settings/retention', { signal })).data
export const saveRetention = async (changes: Partial<RetentionPeriods>) =>
  (await api.put<RetentionSettings>('/settings/retention', changes)).data
export const previewRetention = async (changes: Partial<RetentionPeriods>) =>
  (await api.post<RetentionPreview>('/settings/retention/preview', changes)).data

export type PrivacyNotice = {
  contact: { name: string | null; email: string | null }
  retention: RetentionPeriods & {
    mfaChallengeDays: number
    refreshTokenDays: number
    sessionDays: number
    accountTokenDays: number
    notificationDays: number
    auditIpDays: number
    backupRunDays: number
  }
  services: { cloudStorage: boolean; cloudBackups: boolean; ai: boolean; email: boolean }
  backups: { dailyDays: number; weeklyDays: number }
}
export const getPrivacyNotice = async (signal?: AbortSignal) =>
  (await api.get<PrivacyNotice>('/privacy', { signal })).data

export type LegalHold = {
  id: number
  reason: string
  placedAt: string
  releasedAt: string | null
  releaseReason: string | null
  ticket: { id: number; title: string; anonymizedAt: string | null } | null
  user: { id: number; displayName: string; erasedAt: string | null } | null
  placedBy: { id: number; displayName: string }
  releasedBy: { id: number; displayName: string } | null
}
export const getLegalHolds = async (released: boolean, signal?: AbortSignal) =>
  (await api.get<LegalHold[]>('/legal-holds', { params: released ? { released: 'true' } : {}, signal })).data
export const placeLegalHold = async (body: { ticketId?: number; userId?: number; reason: string }) =>
  (await api.post<LegalHold>('/legal-holds', body)).data
export const releaseLegalHold = async (id: number, reason: string) =>
  (await api.post<LegalHold>(`/legal-holds/${id}/release`, { reason })).data

export type HandoverWork = {
  requestedTickets: number[]
  assignedTickets: number[]
  managedTickets: number[]
  subtasks: number[]
  pendingApprovals: number[]
  openQuestions: number[]
  teamsLed: string[]
  teamsManaged: string[]
  departmentsHeaded: string[]
  directReports: number
}
export type ErasureCheck = {
  user: { id: number; displayName: string; role: string; status: string; erasedAt: string | null }
  onHold: boolean
  blocked: boolean
  work: HandoverWork
}
export const getErasureCheck = async (userId: number, signal?: AbortSignal) =>
  (await api.get<ErasureCheck>(`/users/${userId}/erasure-check`, { signal })).data
export const eraseUser = async (userId: number, body: { reason: string; code: string; confirmName: string }) =>
  (await api.post<{ message: string; anonymizedTickets: number }>(`/users/${userId}/erase`, body)).data

/** Plain-language lines for what still has to be handed over. */
export function handoverLines(work: HandoverWork) {
  const tickets = (ids: number[]) => ids.map((id) => `#${id}`).join(', ')
  return [
    work.requestedTickets.length && `Open requests they raised: ${tickets(work.requestedTickets)}`,
    work.assignedTickets.length && `Tickets assigned to them: ${tickets(work.assignedTickets)}`,
    work.managedTickets.length && `Tickets they are responsible for: ${tickets(work.managedTickets)}`,
    work.subtasks.length && `Open subtasks: ${work.subtasks.length}`,
    work.pendingApprovals.length && `Approvals waiting on them: ${tickets(work.pendingApprovals)}`,
    work.openQuestions.length && `Approval questions they asked: ${tickets(work.openQuestions)}`,
    work.teamsLed.length && `Team lead of: ${work.teamsLed.join(', ')}`,
    work.teamsManaged.length && `Manager of: ${work.teamsManaged.join(', ')}`,
    work.departmentsHeaded.length && `Head of: ${work.departmentsHeaded.join(', ')}`,
    work.directReports && `${work.directReports} ${work.directReports === 1 ? 'person reports' : 'people report'} to them`,
  ].filter((line): line is string => Boolean(line))
}

export type BlockedErasure = { id: number; displayName: string; onHold: boolean; work: HandoverWork | null }
export const getBlockedErasures = async (signal?: AbortSignal) =>
  (await api.get<BlockedErasure[]>('/privacy/erasure-blocked', { signal })).data

export type ExportKind = 'MY_DATA' | 'MY_WORK' | 'ALL_TICKETS' | 'PERSON_DATA'
export type DataExport = {
  id: number
  kind: ExportKind
  format: 'CSV' | 'ZIP'
  filters: Record<string, string | number>
  reason: string | null
  status: 'QUEUED' | 'RUNNING' | 'READY' | 'FAILED' | 'EXPIRED'
  ticketCount: number | null
  byteSize: number | null
  error: string | null
  createdAt: string
  finishedAt: string | null
  expiresAt: string | null
  subject: { id: number; displayName: string } | null
  requestedBy?: { id: number; displayName: string; role: string }
}
export const exportKindLabels: Record<ExportKind, string> = {
  MY_DATA: 'My data',
  MY_WORK: 'My work',
  ALL_TICKETS: 'All tickets',
  PERSON_DATA: "One person's data",
}
export const exportStatusLabels: Record<DataExport['status'], string> = {
  QUEUED: 'Waiting',
  RUNNING: 'Being prepared',
  READY: 'Ready to download',
  FAILED: 'Failed',
  EXPIRED: 'Expired',
}
export const requestExport = async (body: {
  kind: ExportKind
  format?: 'CSV' | 'ZIP'
  filters?: Record<string, string | number>
  reason?: string
  subjectUserId?: number
}) => (await api.post<DataExport>('/exports', body)).data
export const getMyExports = async (signal?: AbortSignal) =>
  (await api.get<DataExport[]>('/exports', { signal })).data
export const getAllExports = async (signal?: AbortSignal) =>
  (await api.get<DataExport[]>('/exports/all', { signal })).data

/** Saves a finished export through the signed-in session. */
export async function downloadExport(item: DataExport) {
  const response = await api.get<Blob>(`/exports/${item.id}/file`, { responseType: 'blob', timeout: 120000 })
  const disposition = String(response.headers['content-disposition'] ?? '')
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `export-${item.id}.${item.format.toLowerCase()}`
  const url = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const formatBytes = (bytes: number | null) =>
  bytes === null ? '' : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
