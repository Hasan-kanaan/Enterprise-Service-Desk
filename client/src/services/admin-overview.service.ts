import api from './api'
import type { AuditEvent } from './audit.service'

/** What needs an administrator's attention: GET /admin/overview. */
export type AdminOverview = {
  checkedAt: string
  approvals: {
    waiting: number
    oldestRequestedAt: string | null
    /** An undecided approver is inactive, or past the escalation time. */
    stuck: number
    waitingForRequester: number
  }
  lineManagers: { inactive: number; none: number }
  accounts: { notActivated: number; failedInvitations: number }
  mfa: { notSetUp: number; locked: number }
  teamsWithoutManager: number
  /** Null while automatic routing is off. */
  unroutableCategories: { id: number; name: string }[] | null
  announcement: {
    id: number
    message: string
    level: string
    endsAt: string | null
  } | null
  recentChanges: Pick<
    AuditEvent,
    'id' | 'createdAt' | 'action' | 'entityType' | 'entityId' | 'entityLabel' | 'actorName'
  >[]
  /** Super admin only. */
  system: {
    workersNeedingAttention: { label: string; status: string }[]
    failedEmails: number
    backup: { alert: boolean; enabled: boolean; lastSuccessAt: string | null }
    mail: { configured: boolean; reachable: boolean | null }
  } | null
}

export async function getAdminOverview(signal: AbortSignal) {
  return (await api.get<AdminOverview>('/admin/overview', { signal })).data
}
