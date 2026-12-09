import type { NamedOption, Person, TicketStatus, WorkCycle } from './tickets'
export type AssignmentTeam = NamedOption
export type Workspace = { ledTeams: NamedOption[] }
export type TicketOperations = {
  permissions: {
    edit: boolean
    take: boolean
    transfer: boolean
    assignTeam: boolean
    assignAgent: boolean
    createSubtask: boolean
    reopen: boolean
    /** Responsible manager only, while the ticket is open. */
    decline: boolean
    /** Responsible manager or team lead. */
    setPriority: boolean
    statuses: TicketStatus[]
  }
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
}
export type SubtaskOperations = {
  parentVisible: boolean
  subtask: Subtask
  historical: boolean
  frozen: boolean
  permissions: { edit: boolean; assignTeam: boolean; assignAgent: boolean }
  teams: AssignmentTeam[]
}
export type SubtaskInput = {
  title: string
  description: string
  status?: SubtaskStatus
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
  subtasksAccess: 'NONE' | 'FILTERED' | 'ALL'
  cycles: SupportCycle[]
}
export type BoardSpecialty = { name: string; matches: boolean }
export type BoardAgent = {
  id: number
  displayName: string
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
  canChangeTeam: boolean
  teams: BoardTeam[]
  /** More teams matched than shown; search by name to reach the rest. */
  teamsTruncated: boolean
}
