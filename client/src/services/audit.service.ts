import type { UserRole } from '@/types/auth'

export type AuditEvent = {
  id: number
  createdAt: string
  scope: 'BUSINESS' | 'SECURITY' | 'TECHNICAL'
  action: string
  entityType: string
  entityId: string | null
  entityLabel: string | null
  actorId: number | null
  actorName: string | null
  actorRole: UserRole | null
  /** Super admin only. */
  sessionId?: string | null
  requestId?: string | null
  ipAddress?: string | null
  changes: Record<string, { from: unknown; to: unknown }> | null
  details: Record<string, unknown> | null
}

/** Action groups for the filter; `security` ones are super admin only. */
export const actionGroups: { value: string; label: string; security?: boolean }[] = [
  { value: 'account', label: 'Accounts' },
  { value: 'profile', label: 'Own profile changes' },
  { value: 'team', label: 'Teams' },
  { value: 'region', label: 'Regions' },
  { value: 'department', label: 'Departments' },
  { value: 'specialty', label: 'Specialties' },
  { value: 'category', label: 'Categories' },
  { value: 'tag', label: 'Tags' },
  { value: 'routing', label: 'Routing' },
  { value: 'settings', label: 'Settings' },
  { value: 'announcement', label: 'Announcements' },
  { value: 'article', label: 'Help articles' },
  { value: 'knowledge', label: 'Company knowledge' },
  { value: 'approval', label: 'Approvals moved on by an administrator' },
  { value: 'auth', label: 'Sign-ins and sign-outs', security: true },
  { value: 'session', label: 'Session revocations', security: true },
  { value: 'password', label: 'Passwords', security: true },
  { value: 'setup', label: 'Initial setup', security: true },
  { value: 'backup', label: 'Database backups', security: true },
  { value: 'mfa', label: 'Two-step sign-in', security: true },
]

export const entityTypes: { value: string; label: string }[] = [
  { value: 'User', label: 'Account' },
  { value: 'Session', label: 'Session' },
  { value: 'Team', label: 'Team' },
  { value: 'Region', label: 'Region' },
  { value: 'Department', label: 'Department' },
  { value: 'Specialty', label: 'Specialty' },
  { value: 'Category', label: 'Category' },
  { value: 'Tag', label: 'Tag' },
  { value: 'Settings', label: 'Settings' },
  { value: 'Routing', label: 'Routing' },
  { value: 'Announcement', label: 'Announcement' },
  { value: 'HelpArticle', label: 'Help article' },
  { value: 'KnowledgeDocument', label: 'Company document' },
  { value: 'Backup', label: 'Database backup' },
  { value: 'Ticket', label: 'Ticket' },
]

/** What happened, as a verb phrase; `self` actions name no other record. */
const verbs: Record<string, string> = {
  'account.created': 'created the account',
  'account.updated': 'edited the account',
  'account.line_managers_changed': 'changed the line managers of',
  'account.role_changed': 'changed the role of',
  'account.deactivated': 'deactivated',
  'account.reactivated': 'reactivated',
  'account.activation_sent': 'sent an activation email to',
  'account.activated': 'activated their account',
  'account.ownership_transferred': 'transferred ownership (super admin) to',
  'account.ownership_recovered': 'Ownership (super admin) recovered from the server for',
  'profile.updated': 'updated their profile',
  'password.changed': 'changed the password of',
  'password.reset_sent': 'sent a password reset to',
  'password.reset_completed': 'reset their password',
  'auth.sign_in': 'signed in',
  'auth.sign_in_failed': 'Failed sign-in for',
  'auth.sign_out': 'signed out',
  'session.revoked': 'ended sessions of',
  'setup.started': 'Initial setup started for',
  'team.created': 'created the team',
  'team.renamed': 'renamed the team',
  'team.coverage_changed': 'changed the coverage of',
  'team.archived': 'archived the team',
  'team.reactivated': 'reactivated the team',
  'team.member_added': 'added a member to',
  'team.member_removed': 'removed a member from',
  'team.manager_assigned': 'assigned a manager to',
  'team.manager_removed': 'removed the manager of',
  'team.lead_assigned': 'assigned a team lead to',
  'team.lead_removed': 'removed the team lead of',
  'specialty.linked': 'added a specialty to',
  'specialty.unlinked': 'removed a specialty from',
  'category.form_changed': 'changed the form of',
  'routing.updated': 'changed',
  'routing.category_specialties_changed': 'changed the routing specialties of',
  'settings.updated': 'changed',
  'announcement.created': 'published the announcement',
  'announcement.updated': 'edited the announcement',
  'announcement.ended': 'ended the announcement',
  'article.published': 'published the help article',
  'article.archived': 'archived the help article',
  'article.restored': 'restored the help article',
  'knowledge.published': 'published the company document',
  'knowledge.rejected': 'rejected the company document',
  'backup.requested': 'started a manual',
  'approval.approved_on_behalf': 'approved on behalf of an approver:',
  'approval.skipped': 'skipped approval for',
  'mfa.enabled': 'turned on two-step sign-in',
  'mfa.replaced': 'replaced their authenticator app',
  'mfa.disabled': 'turned off two-step sign-in',
  'mfa.recovery_codes_created': 'created new recovery codes',
  'mfa.recovery_code_used': 'used a recovery code',
  'mfa.code_failed': 'entered a wrong two-step code',
  'mfa.locked': 'had two-step sign-in locked after too many wrong codes',
  'mfa.reset': 'reset two-step sign-in for',
  'mfa.requirement_changed': 'changed the two-step sign-in requirement for',
}
const selfActions = new Set([
  'account.activated',
  'profile.updated',
  'password.reset_completed',
  'auth.sign_in',
  'auth.sign_out',
  'mfa.enabled',
  'mfa.replaced',
  'mfa.disabled',
  'mfa.recovery_codes_created',
  'mfa.recovery_code_used',
  'mfa.code_failed',
  'mfa.locked',
])
/** Events with no person behind them read as a sentence on their own. */
const impersonal = new Set([
  'auth.sign_in_failed',
  'setup.started',
  'account.ownership_recovered',
])
const genericVerbs: Record<string, string> = {
  created: 'created the',
  renamed: 'renamed the',
  archived: 'archived the',
  reactivated: 'reactivated the',
}

export function describeAuditEvent(event: AuditEvent) {
  const actor = event.actorName ?? 'Someone'
  const target = event.entityLabel ?? (event.entityId ? `#${event.entityId}` : '')
  if (impersonal.has(event.action)) return `${verbs[event.action]} ${target || 'an unknown account'}`
  if (selfActions.has(event.action)) return `${actor} ${verbs[event.action]}`
  const [noun, verb] = event.action.split('.')
  const phrase = verbs[event.action] ?? (genericVerbs[verb] ? `${genericVerbs[verb]} ${noun}` : event.action)
  return `${actor} ${phrase} ${target}`.trim()
}

const fieldLabels: Record<string, string> = {
  displayName: 'Name',
  jobTitle: 'Job title',
  phone: 'Phone',
  teamLead: 'Team lead',
  formVersion: 'Form version',
  startsAt: 'Starts',
  endsAt: 'Ends',
}
export const fieldLabel = (field: string) =>
  fieldLabels[field] ??
  field.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (first) => first.toUpperCase())

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
export function formatAuditValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'empty'
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (typeof value === 'string' && ISO.test(value))
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  if (Array.isArray(value)) return value.length ? value.map(formatAuditValue).join(', ') : 'none'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}
