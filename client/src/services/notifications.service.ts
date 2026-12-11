import api from './api'
import type { Page } from '@/hooks/usePagedList'
import type { UserRole } from '@/types/auth'

export const notificationTypes = [
  'PRIMARY_AGENT_ASSIGNED',
  'SUBTASK_ASSIGNED',
  'REQUESTER_MESSAGE',
  'SUPPORT_MESSAGE',
  'WAITING_FOR_EMPLOYEE',
  'RESOLVED',
  'REOPENED',
  'MANAGER_TRANSFERRED',
  'AUTO_CLOSE_WARNING',
  'WAITING_REMINDER',
  'LOW_RATING',
  'CLOSED_NO_RESPONSE',
  'WATCHER_ADDED',
  'CLOSED_DUPLICATE',
  'SLA_BREACHED',
  'SLA_ESCALATED',
  'LINE_MANAGERS_CHANGED',
  'TICKET_DECLINED',
  'APPROVAL_REQUESTED',
  'APPROVAL_REMINDER',
  'APPROVAL_ESCALATED',
  'APPROVAL_GRANTED',
  'APPROVAL_STILL_WAITING',
  'APPROVAL_WITHDRAWN',
  'APPROVAL_DECIDED',
  'APPROVED_TICKET_DECLINED',
  'BACKUP_FAILED',
  'APPROVAL_ADMIN_APPROVED',
  'APPROVAL_ADMIN_SKIPPED',
  'APPROVAL_ADMIN_ACTED',
  'APPROVAL_QUESTION',
  'APPROVAL_QUESTION_REMINDER',
  'APPROVAL_ANSWERED',
  'DATA_EXPORT_REQUESTED',
] as const
export type NotificationType = (typeof notificationTypes)[number]

export type Notification = {
  id: number
  type: NotificationType
  ticketId: number | null
  subtaskId: number | null
  createdAt: string
  readAt: string | null
  /** Sent because the recipient follows the ticket. */
  watching?: boolean
  actor: { id: number; displayName: string } | null
  /** For DATA_EXPORT_REQUESTED: the export it is about. */
  dataExport?: { id: number; format: 'CSV' | 'ZIP'; ticketCount: number | null } | null
}

export const notificationTypeLabels: Record<NotificationType, string> = {
  PRIMARY_AGENT_ASSIGNED: 'Ticket assigned',
  SUBTASK_ASSIGNED: 'Subtask assigned',
  REQUESTER_MESSAGE: 'Requester replies',
  SUPPORT_MESSAGE: 'Support replies',
  WAITING_FOR_EMPLOYEE: 'Waiting on you',
  RESOLVED: 'Resolved',
  REOPENED: 'Reopened',
  MANAGER_TRANSFERRED: 'Responsibility transferred',
  AUTO_CLOSE_WARNING: 'Closing soon',
  WAITING_REMINDER: 'Waiting reminders',
  LOW_RATING: 'Low ratings',
  CLOSED_NO_RESPONSE: 'Closed with no reply',
  WATCHER_ADDED: 'Added as a watcher',
  CLOSED_DUPLICATE: 'Closed as a duplicate',
  SLA_BREACHED: 'Missed response targets',
  SLA_ESCALATED: 'Escalated overdue tickets',
  LINE_MANAGERS_CHANGED: 'Line manager changes',
  TICKET_DECLINED: 'Declined',
  APPROVAL_REQUESTED: 'Approval requests',
  APPROVAL_REMINDER: 'Approval reminders',
  APPROVAL_ESCALATED: 'Approvals passed to you',
  APPROVAL_GRANTED: 'Request approved',
  APPROVAL_STILL_WAITING: 'Approval still waiting',
  APPROVAL_WITHDRAWN: 'Approval no longer needed',
  APPROVAL_DECIDED: 'Decided by another approver',
  APPROVED_TICKET_DECLINED: 'Approved request declined by support',
  BACKUP_FAILED: 'Database backup failed',
  APPROVAL_ADMIN_APPROVED: 'Approved by an administrator',
  APPROVAL_ADMIN_SKIPPED: 'Approval skipped by an administrator',
  APPROVAL_ADMIN_ACTED: 'Administrator acted on an approval',
  APPROVAL_QUESTION: 'Question from your approver',
  APPROVAL_QUESTION_REMINDER: 'Reminder: your approver is waiting for an answer',
  APPROVAL_ANSWERED: 'Requester answered a question',
  DATA_EXPORT_REQUESTED: 'Tickets exported',
}

/** Anyone can be asked to approve; these open the approval page. */
const approverTypes: NotificationType[] = [
  'APPROVAL_REQUESTED',
  'APPROVAL_REMINDER',
  'APPROVAL_ESCALATED',
  'APPROVAL_WITHDRAWN',
  'APPROVAL_DECIDED',
  'APPROVED_TICKET_DECLINED',
  'APPROVAL_ADMIN_ACTED',
  'APPROVAL_ANSWERED',
]

const employeeTypes: NotificationType[] = [
  'SUPPORT_MESSAGE',
  'WAITING_FOR_EMPLOYEE',
  'RESOLVED',
  'REOPENED',
  'AUTO_CLOSE_WARNING',
  'WAITING_REMINDER',
  'CLOSED_NO_RESPONSE',
  'WATCHER_ADDED',
  'CLOSED_DUPLICATE',
  'LINE_MANAGERS_CHANGED',
  'APPROVAL_GRANTED',
  'APPROVAL_STILL_WAITING',
  'APPROVAL_ADMIN_APPROVED',
  'APPROVAL_ADMIN_SKIPPED',
  'APPROVAL_QUESTION',
  'APPROVAL_QUESTION_REMINDER',
  ...approverTypes,
]
const managerTypes: NotificationType[] = ['LOW_RATING', 'SLA_ESCALATED']
/** Always emailed, so they have no setting. */
const alwaysEmailed: NotificationType[] = ['TICKET_DECLINED', 'BACKUP_FAILED', 'DATA_EXPORT_REQUESTED']
export function notificationTypesFor(role: UserRole): NotificationType[] {
  if (role === 'EMPLOYEE') return employeeTypes
  return notificationTypes.filter(
    (type) =>
      !alwaysEmailed.includes(type) &&
      (!managerTypes.includes(type) || role === 'MANAGER'),
  )
}

export const BELL_NOTIFICATION_LIMIT = 8

export async function getNotifications(signal: AbortSignal) {
  const [list, count] = await Promise.all([
    api.get<Page<Notification>>('/notifications', {
      params: { limit: BELL_NOTIFICATION_LIMIT },
      signal,
    }),
    api.get<{ count: number }>('/notifications/unread-count', { signal }),
  ])
  return {
    records: list.data.items,
    hasMore: list.data.hasMore,
    unread: count.data.count,
  }
}
export async function markNotificationRead(id: number) {
  await api.patch(`/notifications/${id}/read`)
}
export async function markAllNotificationsRead(type?: NotificationType) {
  await api.patch('/notifications/read-all', undefined, {
    params: type ? { type } : undefined,
  })
}

const requesterTicketTypes: NotificationType[] = [
  'SUPPORT_MESSAGE',
  'WAITING_FOR_EMPLOYEE',
  'RESOLVED',
  'AUTO_CLOSE_WARNING',
  'WAITING_REMINDER',
  'CLOSED_NO_RESPONSE',
  'CLOSED_DUPLICATE',
  'TICKET_DECLINED',
  'APPROVAL_GRANTED',
  'APPROVAL_STILL_WAITING',
  'APPROVAL_ADMIN_APPROVED',
  'APPROVAL_ADMIN_SKIPPED',
  'APPROVAL_QUESTION',
  'APPROVAL_QUESTION_REMINDER',
]

export function notificationDestination(record: Notification, role: UserRole) {
  if (record.type === 'LINE_MANAGERS_CHANGED') return '/profile'
  if (record.type === 'BACKUP_FAILED') return '/admin/system-health'
  if (record.type === 'DATA_EXPORT_REQUESTED') return '/admin/data-protection'
  if (record.ticketId && approverTypes.includes(record.type))
    return `/approvals/${record.ticketId}`
  if (
    record.ticketId &&
    (record.watching ||
      record.type === 'WATCHER_ADDED' ||
      requesterTicketTypes.includes(record.type) ||
      role === 'ADMIN' ||
      role === 'SUPER_ADMIN')
  )
    return `/tickets/${record.ticketId}`
  if (record.subtaskId && role !== 'EMPLOYEE')
    return `/work/subtasks/${record.subtaskId}`
  return record.ticketId ? `/tickets/${record.ticketId}` : null
}

/** Wording for someone following a ticket they did not request. */
function watchingText(record: Notification) {
  const ticket = `ticket #${record.ticketId}`
  const Ticket = `Ticket #${record.ticketId}`
  const actor = record.actor?.displayName
  switch (record.type) {
    case 'WATCHER_ADDED':
      return actor
        ? `${actor} added you as a watcher on ${ticket}.`
        : `You were added as a watcher on ${ticket}.`
    case 'SUPPORT_MESSAGE':
      return actor
        ? `${actor} from support replied on ${ticket}, which you follow.`
        : `Support replied on ${ticket}, which you follow.`
    case 'WAITING_FOR_EMPLOYEE':
      return `Support is waiting for the requester's reply on ${ticket}, which you follow.`
    case 'RESOLVED':
      return `${Ticket}, which you follow, was resolved.`
    case 'REOPENED':
      return `${Ticket}, which you follow, was reopened.`
    case 'CLOSED_NO_RESPONSE':
      return `${Ticket}, which you follow, was closed because the requester didn't reply.`
    case 'CLOSED_DUPLICATE':
      return `${Ticket}, which you follow, was closed as a duplicate of another ticket.`
    case 'TICKET_DECLINED':
      return `${Ticket}, which you follow, was declined. Open it to see why.`
    case 'APPROVAL_GRANTED':
      return `${Ticket}, which you follow, was approved and passed to support.`
    default:
      return `There is an update on ${ticket}, which you follow.`
  }
}

export function notificationText(record: Notification) {
  if (record.watching || record.type === 'WATCHER_ADDED') return watchingText(record)
  const ticket = `ticket #${record.ticketId}`
  const actor = record.actor?.displayName
  switch (record.type) {
    case 'PRIMARY_AGENT_ASSIGNED':
      return actor
        ? `${actor} assigned you ${ticket}.`
        : `You were assigned ${ticket}.`
    case 'SUBTASK_ASSIGNED':
      return actor
        ? `${actor} assigned you a subtask on ${ticket}.`
        : `You were assigned a subtask on ${ticket}.`
    case 'REQUESTER_MESSAGE':
      return actor
        ? `${actor} replied on ${ticket}.`
        : `The requester replied on ${ticket}.`
    case 'SUPPORT_MESSAGE':
      return actor
        ? `${actor} from support replied on ${ticket}.`
        : `Support replied on ${ticket}.`
    case 'WAITING_FOR_EMPLOYEE':
      return `Ticket #${record.ticketId} is waiting for your response.`
    case 'RESOLVED':
      return actor
        ? `${actor} resolved ticket #${record.ticketId}. Rate how it went.`
        : `Ticket #${record.ticketId} was resolved. Rate how it went.`
    case 'REOPENED':
      return actor
        ? `${actor} reopened ticket #${record.ticketId}.`
        : `Ticket #${record.ticketId} was reopened.`
    case 'AUTO_CLOSE_WARNING':
      return `Ticket #${record.ticketId} will close automatically soon. Reopen it if the issue isn't fixed.`
    case 'WAITING_REMINDER':
      return `Reminder: ticket #${record.ticketId} is still waiting for your response. If we don't hear back, it will close automatically.`
    case 'CLOSED_NO_RESPONSE':
      return `Ticket #${record.ticketId} was closed because we didn't hear back. Reply to reopen it.`
    case 'CLOSED_DUPLICATE':
      return `Ticket #${record.ticketId} was closed because the same issue is being handled in another ticket, which you now follow.`
    case 'TICKET_DECLINED':
      return `Ticket #${record.ticketId} was declined. Open it to see why.`
    case 'APPROVAL_REQUESTED':
      return actor
        ? `${actor} asked for your approval on ${ticket}.`
        : `Ticket #${record.ticketId} needs your approval.`
    case 'APPROVAL_REMINDER':
      return `Reminder: ${ticket} is still waiting for your approval.`
    case 'APPROVAL_ESCALATED':
      return `Ticket #${record.ticketId} waited too long for approval and was passed to you.`
    case 'APPROVAL_GRANTED':
      return actor
        ? `${actor} approved ${ticket}. It is now with support.`
        : `Ticket #${record.ticketId} was approved. It is now with support.`
    case 'APPROVAL_STILL_WAITING':
      return `Ticket #${record.ticketId} is still waiting for approval and there is nobody else to ask. Contact your line manager, or cancel it.`
    case 'APPROVAL_WITHDRAWN':
      return actor
        ? `${actor} cancelled ${ticket}, so it no longer needs your approval.`
        : `Ticket #${record.ticketId} was cancelled and no longer needs your approval.`
    case 'APPROVAL_DECIDED':
      return `Ticket #${record.ticketId} no longer needs your decision: another approver decided it.`
    case 'APPROVED_TICKET_DECLINED':
      return `Support declined ${ticket}, which you approved.`
    case 'APPROVAL_ADMIN_APPROVED':
      return `An administrator${actor ? `, ${actor},` : ''} approved ${ticket} on behalf of the approver. It is now with support.`
    case 'APPROVAL_ADMIN_SKIPPED':
      return `An administrator${actor ? `, ${actor},` : ''} skipped approval for ${ticket}. It is now with support.`
    case 'APPROVAL_ADMIN_ACTED':
      return `An administrator${actor ? `, ${actor},` : ''} acted on the approval for ${ticket}. Open it to see what changed.`
    case 'APPROVAL_QUESTION':
      return actor
        ? `${actor} has a question about ${ticket} before approving it. Open it to answer.`
        : `Your approver has a question about ${ticket}. Open it to answer.`
    case 'APPROVAL_QUESTION_REMINDER':
      return `Your approver is still waiting for your answer on ${ticket}.`
    case 'APPROVAL_ANSWERED':
      return actor
        ? `${actor} answered a question on ${ticket}. It is waiting for your decision.`
        : `The requester answered a question on ${ticket}.`
    case 'MANAGER_TRANSFERRED':
      return actor
        ? `${actor} transferred responsibility for ${ticket} to you.`
        : `Responsibility for ${ticket} was transferred to you.`
    case 'LOW_RATING':
      return actor
        ? `${actor} gave ${ticket} a low rating. It may need a follow-up.`
        : `Ticket #${record.ticketId} got a low rating. It may need a follow-up.`
    case 'SLA_BREACHED':
      return `Ticket #${record.ticketId} missed its response target. Check in with whoever is working on it.`
    case 'SLA_ESCALATED':
      return `Ticket #${record.ticketId} is still past its response target and was escalated to you.`
    case 'LINE_MANAGERS_CHANGED':
      return actor
        ? `${actor} updated your line managers. See them on your profile.`
        : 'Your line managers were updated. See them on your profile.'
    case 'BACKUP_FAILED':
      return 'The database backup failed. Open System health to see why and back up again.'
    case 'DATA_EXPORT_REQUESTED': {
      const count = record.dataExport?.ticketCount
      const what = count == null ? 'tickets' : `${count.toLocaleString('en-US')} ${count === 1 ? 'ticket' : 'tickets'}`
      return `${actor ?? 'Someone'} exported ${what} as ${record.dataExport?.format ?? 'a file'}. See who, why and which filters on Data protection.`
    }
    default:
      return 'Service desk update.'
  }
}

export type NotificationPreference = { type: NotificationType; email: boolean }

export const notificationEmailDescriptions: Record<NotificationType, string> = {
  PRIMARY_AGENT_ASSIGNED: 'A ticket is assigned to you.',
  SUBTASK_ASSIGNED: 'A subtask is assigned to you.',
  REQUESTER_MESSAGE: 'A requester replies on a ticket you work on.',
  SUPPORT_MESSAGE: 'Support replies on your request.',
  WAITING_FOR_EMPLOYEE: 'Support needs your response to continue.',
  RESOLVED: 'Your request is resolved.',
  REOPENED: 'A ticket you are involved in is reopened.',
  MANAGER_TRANSFERRED: 'Responsibility for a ticket is transferred to you.',
  AUTO_CLOSE_WARNING: 'A resolved request is about to close automatically.',
  WAITING_REMINDER: 'Reminders while support is still waiting for your response.',
  LOW_RATING: 'A requester gives one of your tickets 1 or 2 stars.',
  CLOSED_NO_RESPONSE: "Your request closed because support didn't hear back.",
  WATCHER_ADDED: 'Someone added you as a watcher on their ticket. Updates on tickets you follow use the same types above.',
  CLOSED_DUPLICATE: 'Your request is closed because the same issue is handled in another ticket.',
  SLA_BREACHED: 'A ticket on the team you lead misses its response target.',
  SLA_ESCALATED: 'A ticket you are responsible for is still overdue after its team lead was told.',
  LINE_MANAGERS_CHANGED: 'Your line managers change. Shown in the app only, never emailed.',
  TICKET_DECLINED: 'A request you raised or follow is declined. Always emailed.',
  APPROVAL_REQUESTED: 'Someone asks for your approval on their request.',
  APPROVAL_REMINDER: 'Reminders about a request still waiting for your approval.',
  APPROVAL_ESCALATED: 'A request waited too long for approval and is passed to you.',
  APPROVAL_GRANTED: 'Your request is approved and passed to support.',
  APPROVAL_STILL_WAITING: 'Your request is still waiting for approval and there is nobody else to ask.',
  APPROVAL_WITHDRAWN: 'A request you were asked to approve is cancelled.',
  APPROVAL_DECIDED: 'Another approver decided a request you were asked to approve.',
  APPROVED_TICKET_DECLINED: 'Support declines a request you approved.',
  BACKUP_FAILED: 'A database backup fails (super admin). Always emailed.',
  APPROVAL_ADMIN_APPROVED: 'An administrator approves your request on behalf of your approver.',
  APPROVAL_ADMIN_SKIPPED: 'An administrator skips approval on your request.',
  APPROVAL_ADMIN_ACTED: 'An administrator approves or skips a request you were asked to approve.',
  APPROVAL_QUESTION: 'An approver asks you a question about your request.',
  APPROVAL_QUESTION_REMINDER: 'Reminders about an approver question still waiting for your answer.',
  APPROVAL_ANSWERED: 'A requester answers a question on a request waiting for your approval.',
  DATA_EXPORT_REQUESTED: 'Someone exports all tickets (super admin). Always emailed.',
}

export async function getNotificationPreferences(signal: AbortSignal) {
  return (
    await api.get<{ items: NotificationPreference[] }>(
      '/notifications/preferences',
      { signal },
    )
  ).data.items
}
export async function updateNotificationPreferences(
  items: NotificationPreference[],
) {
  return (
    await api.put<{ items: NotificationPreference[] }>(
      '/notifications/preferences',
      { items },
    )
  ).data.items
}
