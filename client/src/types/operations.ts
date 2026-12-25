import type { NamedOption, Person, TicketStatus, WorkCycle } from './tickets'
export type AssignmentTeam = NamedOption
export type Workspace = { teams: NamedOption[] }
export type TicketOperations = {
  permissions: {
    edit: boolean
    take: boolean
    assign: boolean
    createSubtask: boolean
    unmerge: boolean
    close: boolean
    reopen: boolean
    decline: boolean
    setPriority: boolean
    statuses: TicketStatus[]
  }
  myTeams: AssignmentTeam[]
  teams: AssignmentTeam[]
  subtaskTeams: AssignmentTeam[]
}
export const subtaskStatuses = [
  'TODO',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const
export type SubtaskStatus = (typeof subtaskStatuses)[number]
export type Subtask = {
  id: number
  ticketId: number
  createdInCycleId: number
  title: string
  description: string
  status: SubtaskStatus
  assignedTeamId: number | null
  assignedAgentId: number | null
  completedById: number | null
  completedAt: string | null
  createdAt: string
  updatedAt: string
  assignedTeam?: NamedOption | null
  assignedAgent?: Person | null
  completedBy?: Person | null
  /** Lists only: the parent ticket was resolved, closed, cancelled or declined. */
  ticketEnded?: boolean
  reopenings?: {
    id: number
    reason: string | null
    previousStatus: SubtaskStatus
    completedAt: string | null
    createdAt: string
    completedBy: Person | null
    reopenedBy: Person | null
  }[]
}
export type OpenSubtask = { id: number; title: string; team: NamedOption | null; agent: { id: number; displayName: string } | null }
export type SubtaskOperations = {
  parentVisible: boolean
  subtask: Subtask
  historical: boolean
  frozen: boolean
  permissions: { edit: boolean; assign: boolean; take: boolean }
  teams: AssignmentTeam[]
}
export type SubtaskInput = {
  title: string
  description: string
  status?: SubtaskStatus
  reopenReason?: string
  assignedTeamId?: number | null
  assignedAgentId?: number | null
}
export type SupportCycle = WorkCycle & {
  subtasks?: Subtask[]
  subtasksHasMore?: boolean
  subtasksNextCursor?: string | null
}
export type SupportHistory = {
  ticketId: number
  currentCycleId: number | null
  hasMore: boolean
  nextCursor: string | null
  subtasksAccess: 'NONE' | 'ALL'
  cycles: SupportCycle[]
}
export type BoardSpecialty = { name: string; matches: boolean }
export type BoardAgent = {
  id: number
  displayName: string
  isManager: boolean
  specialties: BoardSpecialty[]
  matchCount: number
  openTickets: number
  inProgressTickets: number
}
export type BoardTeam = {
  id: number
  name: string
  scope: 'REGION' | 'GLOBAL'
  region: string | null
  specialties: BoardSpecialty[]
  matchCount: number
  openTickets: number
  agents: BoardAgent[]
  agentsTruncated: boolean
}
export type AssignmentBoard = {
  ticket: {
    id: number
    category: string
    categorySpecialties: string[]
    assignedTeamId: number | null
    assignedAgentId: number | null
  }
  teams: BoardTeam[]
  /** More teams matched than shown; search by name to reach the rest. */
  teamsTruncated: boolean
}
