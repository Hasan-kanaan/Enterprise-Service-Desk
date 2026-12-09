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
  TICKET_DECLINED: 'Declined by support',
}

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
]
const managerTypes: NotificationType[] = ['LOW_RATING', 'SLA_ESCALATED']
/** Always emailed, so they have no setting. */
const alwaysEmailed: NotificationType[] = ['TICKET_DECLINED']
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
]

export function notificationDestination(record: Notification, role: UserRole) {
  if (record.type === 'LINE_MANAGERS_CHANGED') return '/profile'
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
      return `Support declined ${ticket}, which you follow. Open it to see why.`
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
      return `Support declined ticket #${record.ticketId}. Open it to see why.`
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
  TICKET_DECLINED: 'Support declines a request you raised or follow. Always emailed.',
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
