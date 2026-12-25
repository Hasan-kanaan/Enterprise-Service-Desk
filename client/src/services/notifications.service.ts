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
  'AUTO_CLOSE_WARNING',
  'WAITING_REMINDER',
  'LOW_RATING',
  'CLOSED_NO_RESPONSE',
  'WAITING_CLOSE_WARNING',
  'CLOSED_AUTOMATICALLY',
  'WATCHER_ADDED',
  'TICKET_MERGED',
  'TICKET_UNMERGED',
  'SLA_BREACHED',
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
  'REQUEST_WATCHER_ADDED',
  'TICKET_REACHED_TEAM',
  'SUBTASK_REACHED_TEAM',
  'PRIMARY_AGENT_UNASSIGNED',
  'SUBTASK_UNASSIGNED',
  'REQUESTER_CANCELLED',
  'REQUESTER_CLOSED',
  'ARTICLE_REQUESTED',
  'ARTICLE_SENT_BACK',
  'ARTICLE_REJECTED',
  'ARTICLE_READY',
  'ARTICLE_NOT_USEFUL',
  'ARTICLE_NEEDS_PERSON',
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
  subject?: { id: number; displayName: string } | null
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
  AUTO_CLOSE_WARNING: 'Closing soon',
  WAITING_REMINDER: 'Waiting reminders',
  LOW_RATING: 'Low ratings',
  CLOSED_NO_RESPONSE: 'Closed with no reply',
  WAITING_CLOSE_WARNING: 'Closing soon without your reply',
  CLOSED_AUTOMATICALLY: 'Closed automatically',
  WATCHER_ADDED: 'Added as a follower',
  REQUEST_WATCHER_ADDED: 'Follower added to your request',
  TICKET_MERGED: 'Merged with another request',
  TICKET_UNMERGED: 'No longer merged',
  SLA_BREACHED: 'Late tickets',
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
  TICKET_REACHED_TEAM: 'Tickets for your team',
  SUBTASK_REACHED_TEAM: 'Subtasks for your team',
  PRIMARY_AGENT_UNASSIGNED: 'Ticket taken from you',
  SUBTASK_UNASSIGNED: 'Subtask taken from you',
  REQUESTER_CANCELLED: 'Cancelled by the requester',
  REQUESTER_CLOSED: 'Closed by the requester',
  ARTICLE_REQUESTED: 'Articles to write',
  ARTICLE_SENT_BACK: 'Article sent back',
  ARTICLE_REJECTED: 'Article rejected',
  ARTICLE_READY: 'Articles to review',
  ARTICLE_NOT_USEFUL: 'Article not useful',
  ARTICLE_NEEDS_PERSON: 'Article needs another person',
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
  'WAITING_CLOSE_WARNING',
  'CLOSED_AUTOMATICALLY',
  'REQUESTER_CANCELLED',
  'REQUESTER_CLOSED',
  'WATCHER_ADDED',
  'REQUEST_WATCHER_ADDED',
  'TICKET_MERGED',
  'TICKET_UNMERGED',
  'LINE_MANAGERS_CHANGED',
  'APPROVAL_GRANTED',
  'APPROVAL_STILL_WAITING',
  'APPROVAL_ADMIN_APPROVED',
  'APPROVAL_ADMIN_SKIPPED',
  'APPROVAL_QUESTION',
  'APPROVAL_QUESTION_REMINDER',
  ...approverTypes,
]
const managerTypes: NotificationType[] = ['LOW_RATING', 'SLA_BREACHED', 'TICKET_REACHED_TEAM', 'SUBTASK_REACHED_TEAM', 'ARTICLE_READY', 'ARTICLE_NOT_USEFUL', 'ARTICLE_NEEDS_PERSON']
/** Always emailed, so they have no setting. */
const alwaysEmailed: NotificationType[] = ['TICKET_DECLINED', 'BACKUP_FAILED', 'DATA_EXPORT_REQUESTED']
export function notificationTypesFor(role: UserRole): NotificationType[] {
  if (role !== 'AGENT' && role !== 'MANAGER') return employeeTypes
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
  'WAITING_CLOSE_WARNING',
  'CLOSED_AUTOMATICALLY',
  'REQUEST_WATCHER_ADDED',
  'TICKET_MERGED',
  'TICKET_UNMERGED',
  'TICKET_DECLINED',
  'APPROVAL_GRANTED',
  'APPROVAL_STILL_WAITING',
  'APPROVAL_ADMIN_APPROVED',
  'APPROVAL_ADMIN_SKIPPED',
  'APPROVAL_QUESTION',
  'APPROVAL_QUESTION_REMINDER',
]

const articleTypes: NotificationType[] = ['ARTICLE_REQUESTED', 'ARTICLE_SENT_BACK', 'ARTICLE_READY']

export function notificationDestination(record: Notification, role: UserRole) {
  if (record.type === 'LINE_MANAGERS_CHANGED') return '/profile/details'
  if (record.type === 'BACKUP_FAILED') return '/admin/system-health'
  if (record.type === 'DATA_EXPORT_REQUESTED') return '/admin/data-protection'
  if (record.ticketId && articleTypes.includes(record.type))
    return `/help/from-ticket/${record.ticketId}`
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
        ? `${actor} added you as a follower on ${ticket}.`
        : `You were added as a follower on ${ticket}.`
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
    case 'REQUESTER_CANCELLED':
      return `${Ticket}, which you follow, was cancelled by the requester.`
    case 'REQUESTER_CLOSED':
      return `${Ticket}, which you follow, was closed by the requester.`
    case 'CLOSED_NO_RESPONSE':
      return `${Ticket}, which you follow, was closed because the requester didn't reply.`
    case 'TICKET_MERGED':
      return `Support now handles ${ticket}, which you follow, together with another request.`
    case 'TICKET_UNMERGED':
      return `${Ticket}, which you follow, is handled on its own again.`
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
    case 'REQUEST_WATCHER_ADDED': {
      const happened =
        record.actor && record.actor.id === record.subject?.id
          ? `${actor} now follows ${ticket}.`
          : `${actor ?? 'Support'} added ${record.subject?.displayName ?? 'someone'} as a follower on ${ticket}.`
      return `${happened} They can read the whole ticket. You can remove them on the request page.`
    }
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
      return `Ticket #${record.ticketId} was closed because we didn't hear back. If you still need help, open it and reopen it with a reason.`
    case 'WAITING_CLOSE_WARNING':
      return `Support is waiting for your reply on ticket #${record.ticketId}. Without one, it will close automatically soon.`
    case 'CLOSED_AUTOMATICALLY':
      return `Ticket #${record.ticketId} was resolved and has now closed automatically. If the problem is still there, open it and reopen it with a reason.`
    case 'TICKET_MERGED':
      return `Support now handles ${ticket} together with another request. Updates still come on ${ticket}.`
    case 'TICKET_UNMERGED':
      return `Ticket #${record.ticketId} is handled on its own again.`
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
    case 'ARTICLE_REQUESTED':
      return actor
        ? `${actor} asked you to write a help article from ${ticket}.`
        : `You were asked to write a help article from ${ticket}.`
    case 'ARTICLE_SENT_BACK':
      return `${actor ?? 'A manager'} sent back your help article from ${ticket}. Open it to read what should change.`
    case 'ARTICLE_REJECTED':
      return `${actor ?? 'A manager'} rejected your help article from ${ticket}. Open the ticket to read why.`
    case 'ARTICLE_READY':
      return `The help article from ${ticket} is ready for your review.`
    case 'ARTICLE_NOT_USEFUL':
      return `${actor ?? 'The person you asked'} said a help article from ${ticket} isn't useful. Open the ticket to read why.`
    case 'ARTICLE_NEEDS_PERSON':
      return `The help article from ${ticket} needs another person. Open the ticket to choose someone.`
    case 'TICKET_REACHED_TEAM':
      return `Ticket #${record.ticketId} is now with your team.`
    case 'SUBTASK_REACHED_TEAM':
      return `A subtask on ${ticket} is now with your team. It has no agent yet.`
    case 'PRIMARY_AGENT_UNASSIGNED':
      return `Ticket #${record.ticketId} is no longer assigned to you${actor ? `. ${actor} changed the assignment.` : '.'}`
    case 'SUBTASK_UNASSIGNED':
      return `A subtask on ${ticket} is no longer assigned to you${actor ? `. ${actor} changed the assignment.` : '.'}`
    case 'REQUESTER_CANCELLED':
      return actor ? `${actor} cancelled ${ticket}.` : `Ticket #${record.ticketId} was cancelled.`
    case 'REQUESTER_CLOSED':
      return actor ? `${actor} closed ${ticket}.` : `Ticket #${record.ticketId} was closed.`
    case 'LOW_RATING':
      return actor
        ? `${actor} gave ${ticket} a low rating. It may need a follow-up.`
        : `Ticket #${record.ticketId} got a low rating. It may need a follow-up.`
    case 'SLA_BREACHED':
      return `Ticket #${record.ticketId} missed its response target. Check in with whoever is working on it.`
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
  AUTO_CLOSE_WARNING: 'A resolved request is about to close automatically.',
  WAITING_REMINDER: 'Reminders while support is still waiting for your response.',
  LOW_RATING: 'A requester gives a ticket of your team 1 or 2 stars.',
  CLOSED_NO_RESPONSE: "Your request closed because support didn't hear back.",
  WAITING_CLOSE_WARNING: 'A request waiting for your reply is about to close automatically.',
  CLOSED_AUTOMATICALLY: 'Your resolved request closed by itself.',
  WATCHER_ADDED: 'Someone added you as a follower on their ticket. Updates on tickets you follow use the same types above.',
  REQUEST_WATCHER_ADDED: 'Support adds someone as a follower on your request.',
  TICKET_MERGED: 'Support handles your request together with another one.',
  TICKET_UNMERGED: 'Support handles your request on its own again.',
  SLA_BREACHED: 'A ticket of a team you manage misses its response target.',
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
  ARTICLE_REQUESTED: 'Someone asks you to write a help article from a ticket.',
  ARTICLE_SENT_BACK: 'A manager sends back your article with a note.',
  ARTICLE_REJECTED: 'A manager rejects your article.',
  ARTICLE_READY: 'An article from a ticket of your team waits for your review.',
  ARTICLE_NOT_USEFUL: 'The person you asked says an article is not useful.',
  ARTICLE_NEEDS_PERSON: 'The person writing an article can’t do it anymore.',
  TICKET_REACHED_TEAM: 'A ticket reaches a team you manage.',
  SUBTASK_REACHED_TEAM: 'A subtask without an agent reaches a team you manage.',
  PRIMARY_AGENT_UNASSIGNED: 'A ticket is no longer assigned to you.',
  SUBTASK_UNASSIGNED: 'A subtask is no longer assigned to you.',
  REQUESTER_CANCELLED: 'The requester cancels a ticket you work on or follow.',
  REQUESTER_CLOSED: 'The requester closes a ticket you work on or follow.',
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
