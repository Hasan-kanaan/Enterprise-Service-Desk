import type { TicketApprovalRecord } from '@/services/approvals.service'
export const ticketStatuses = [
  'PENDING_APPROVAL',
  'NEW',
  'ASSIGNED',
  'IN_PROGRESS',
  'WAITING_FOR_EMPLOYEE',
  'BLOCKED',
  'RESOLVED',
  'CLOSED',
  'CANCELLED',
  'DECLINED',
] as const
export type TicketStatus = (typeof ticketStatuses)[number]
export const declineCategories = [
  'OUT_OF_SCOPE',
  'NOT_SUPPORTED',
  'AGAINST_POLICY',
  'OTHER',
] as const
export type DeclineCategory = (typeof declineCategories)[number]
export const ticketPriorities = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const
export type TicketPriority = (typeof ticketPriorities)[number]
export type NamedOption = { id: number; name: string }
export const formFieldTypes = [
  'TEXT',
  'NUMBER',
  'DROPDOWN',
  'DATE',
  'CHECKBOX',
] as const
export type FormFieldType = (typeof formFieldTypes)[number]
export type FormField = {
  key: string
  label: string
  type: FormFieldType
  required: boolean
  helpText?: string
  options?: string[]
}
export type FormAnswerValue = string | number | boolean
export type FormAnswers = Record<string, FormAnswerValue>
/** A ticket's answers to one form version. */
export type FormSubmission = {
  id: number
  formVersionId: number
  version: number
  category: NamedOption
  submittedAt: string
  supersededAt: string | null
  fields: FormField[]
  answers: FormAnswers
}
export type CategoryOption = NamedOption & {
  hint?: string | null
  needsApproval?: boolean
  form?: { versionId: number; fields: FormField[] } | null
}
export type Person = {
  id: number
  displayName: string
  department?: NamedOption | null
  region?: NamedOption | null
  status?: 'ACTIVE' | 'INACTIVE'
  specialties?: { specialty: NamedOption }[]
}
export type Ownership = {
  team: NamedOption | null
  agent: Person | null
}
export type SlaState =
  | 'ON_TRACK'
  | 'DUE_SOON'
  | 'OVERDUE'
  | 'PAUSED'
  | 'MET'
  | 'MISSED'
/** The clock that matters now for a ticket. */
export type SlaCurrent = {
  target: 'FIRST_RESPONSE' | 'RESOLUTION'
  dueAt: string | null
  state: SlaState | null
  /** A running clock standing still now, outside working hours. */
  outsideHours?: boolean
}
export type SlaDetail = {
  firstResponse: { dueAt: string | null; respondedAt: string | null; state: SlaState | null }
  resolution: { dueAt: string | null; state: SlaState | null }
  current: SlaCurrent
}
export type PriorityChange = {
  id: number
  fromPriority: TicketPriority
  toPriority: TicketPriority
  createdAt: string
  changedBy: { id: number; displayName: string } | null
}
export type TicketSummary = {
  isCurrentCollaborator?: boolean
  /** Personal content removed under the retention policy. */
  anonymizedAt?: string | null
  id: number
  title: string
  description: string
  status: TicketStatus
  priority: TicketPriority
  requesterId: number
  categoryId: number
  allRegions: boolean
  allDepartments: boolean
  assignedTeamId: number | null
  assignedAgentId: number | null
  assignedAgent?: Person | null
  helpingTeams?: NamedOption[]
  handledTogether?: { status: TicketStatus; since: string } | null
  mergedInto?: { id: number; title: string; status: TicketStatus } | null
  assignedTeam?: NamedOption | null
  createdAt: string
  updatedAt: string
  resolvedAt: string | null
  autoCloseAt: string | null
  /** When a ticket waiting on the requester closes for no reply. */
  waitingCloseAt?: string | null
  closedAt: string | null
  closeSource?: WorkCycle['closeSource']
  /** Current requester rating, when this user may see it. */
  rating?: number | null
  /** Response target that matters now (lists). */
  sla?: SlaCurrent
  /** Last activity the reader can see; for support it includes notes and subtasks. */
  lastActivityAt?: string
  /** No activity for the configured number of days (support lists). */
  stale?: boolean
}
export type WorkCycle = {
  id: number
  sequenceNumber: number
  type: 'ORIGINAL' | 'REOPENED'
  isCurrent: boolean
  isEnded: boolean
  startedAt: string
  startedBy: Person | null
  startReason: string | null
  startDisposition: 'CONTINUE' | 'RETURN_TO_INTAKE' | null
  outcome: 'RESOLVED' | 'CLOSED' | 'CANCELLED' | 'DECLINED' | null
  endedAt: string | null
  endedBy: Person | null
  closedAt: string | null
  closedBy: Person | null
  closeSource: 'MANUAL' | 'AUTO_TIMEOUT' | 'NO_RESPONSE' | 'DUPLICATE' | null
  resolutionSummary: string | null
  declineSource: 'SUPPORT' | 'APPROVER' | null
  declineCategory: DeclineCategory | null
  declineReason: string | null
  ownership: Ownership & {
    basis: 'CURRENT' | 'END_OF_WORK' | 'RECORDED_AT_MIGRATION' | null
    capturedAt: string | null
  }
}
export type TicketTeam = NamedOption & { managers: { id: number; displayName: string }[] }
export type MergedTicket = { id: number; title: string; status: TicketStatus; requester: { id: number; displayName: string } }
export type TicketDetail = Omit<TicketSummary, 'sla' | 'helpingTeams'> & {
  mergedTickets?: MergedTicket[]
  currentNotice?: {
    kind: 'BLOCKED' | 'WAITING'
    text: string | null
    by: { id: number; displayName: string } | null
    since: string
  } | null
  requester?: Person
  requesterStatus?: 'ACTIVE' | 'INACTIVE'
  /** Staff only: WORKING when they may act on it, VIEWING when they only read it. */
  staffAccess?: 'WORKING' | 'VIEWING'
  category?: NamedOption
  tags?: NamedOption[]
  affectedRegions?: NamedOption[]
  affectedDepartments?: NamedOption[]
  tagIds?: number[]
  affectedRegionIds: number[]
  affectedDepartmentIds: number[]
  ownership: Ownership & { managers: { id: number; displayName: string }[]; helpingTeams: TicketTeam[] }
  currentCycle: WorkCycle | null
  /** Current answers to the category's form. */
  form?: FormSubmission | null
  /** Earlier answers, newest first: kept when answers or the category change. */
  formHistory?: FormSubmission[]
  /** Both response targets. */
  sla?: SlaDetail
  /** Priority history, for the support team only. */
  priorityChanges?: PriorityChange[]
  /** People following the ticket. */
  watchers?: TicketWatcher[]
  /** The viewer only follows this ticket: read it, never change it. */
  watching?: boolean
  /** Line manager approval rounds and skips, oldest first. */
  approvals?: TicketApprovalRecord[]
}
export type TicketChange = {
  id: number
  field: 'TITLE' | 'DESCRIPTION' | 'CATEGORY' | 'REGIONS' | 'DEPARTMENTS' | 'TAGS' | 'ANSWER'
  question: string | null
  before: string | null
  after: string | null
  createdAt: string
  changedBy: Person | null
}
export type TicketChangePage = { items: TicketChange[]; hasMore: boolean; nextCursor: string | null }
type Change<T> = { from: T | null; to: T | null } | null
type EventPerson = { id: number; displayName: string }
export type TicketEvent = {
  id: number
  createdAt: string
  kind: 'CHANGED' | 'SUBTASK_CREATED' | 'TICKET_CREATED'
  reason: string | null
  changedBy: EventPerson | null
  subtask: { id: number; title: string } | null
  status: Change<string>
  priority: Change<TicketPriority>
  team: Change<NamedOption>
  agent: Change<EventPerson>
  mergedInto: Change<{ id: number; title: string }>
}
export type TicketEventPage = { items: TicketEvent[]; hasMore: boolean; nextCursor: string | null }
export type TicketWatcher = {
  createdAt: string
  user: { id: number; displayName: string }
  addedBy: { id: number; displayName: string } | null
}
export type TicketHistory = {
  ticketId: number
  currentCycleId: number | null
  hasMore: boolean
  nextCursor: string | null
  subtasksAccess: 'NONE' | 'ALL'
  cycles: WorkCycle[]
}
export type TicketOptions = {
  requesterDefaults?: { regionId: number | null; departmentId: number | null }
  categories: CategoryOption[]
  tags: NamedOption[]
  regions: NamedOption[]
  departments: NamedOption[]
}
export type TicketInput = {
  title: string
  description: string
  categoryId: number
  priority?: TicketPriority
  tagIds: number[]
  allRegions: boolean
  affectedRegionIds: number[]
  allDepartments: boolean
  affectedDepartmentIds: number[]
  /** The form version shown for the category; null when it has no form. */
  formVersionId?: number | null
  formAnswers?: FormAnswers
}
