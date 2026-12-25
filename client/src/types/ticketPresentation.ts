import type { DeclineCategory, TicketStatus, WorkCycle } from './tickets'
export const statusLabels: Record<TicketStatus, string> = {
  PENDING_APPROVAL: 'Waiting for approval',
  NEW: 'New',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  WAITING_FOR_EMPLOYEE: 'Waiting for employee',
  BLOCKED: 'Blocked',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
  DECLINED: 'Declined',
}
export const declineCategoryLabels: Record<DeclineCategory, string> = {
  OUT_OF_SCOPE: 'Out of scope',
  NOT_SUPPORTED: 'Not supported',
  AGAINST_POLICY: 'Against policy',
  OTHER: 'Other',
}
export const isTerminal = (status: TicketStatus) =>
  ['RESOLVED', 'CLOSED', 'CANCELLED', 'DECLINED'].includes(status)
export const followsAnother = (ticket: { status: TicketStatus; mergedInto?: unknown }) => !!ticket.mergedInto && !isTerminal(ticket.status)
export const canCancel = (status: TicketStatus) =>
  status === 'NEW' || status === 'ASSIGNED' || status === 'PENDING_APPROVAL'
export const canReopen = (status: TicketStatus) =>
  status === 'RESOLVED' || status === 'CLOSED'
export const cycleLabel = (
  cycle: Pick<WorkCycle, 'sequenceNumber' | 'type'>,
) =>
  cycle.type === 'ORIGINAL'
    ? 'Original investigation'
    : `Reopening #${cycle.sequenceNumber - 1}`
export function formatDate(value: string | null, time = false) {
  if (!value) return 'Not recorded'
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    ...(time ? { timeStyle: 'short' as const } : {}),
  }).format(new Date(value))
}
