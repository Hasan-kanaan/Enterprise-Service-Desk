import { NotificationType, UserRole } from '../../generated/prisma/client';
import { ALWAYS_EMAILED_TYPES, IN_APP_ONLY_TYPES } from './notification-events';

const requesterTypes: NotificationType[] = [
  NotificationType.SUPPORT_MESSAGE,
  NotificationType.WAITING_FOR_EMPLOYEE,
  NotificationType.RESOLVED,
  NotificationType.REOPENED,
  NotificationType.AUTO_CLOSE_WARNING,
  NotificationType.WAITING_REMINDER,
  NotificationType.CLOSED_NO_RESPONSE,
  NotificationType.WAITING_CLOSE_WARNING,
  NotificationType.CLOSED_AUTOMATICALLY,
  NotificationType.REQUESTER_CANCELLED,
  NotificationType.REQUESTER_CLOSED,
  NotificationType.WATCHER_ADDED,
  NotificationType.REQUEST_WATCHER_ADDED,
  NotificationType.TICKET_MERGED,
  NotificationType.TICKET_UNMERGED,
  NotificationType.APPROVAL_GRANTED,
  NotificationType.APPROVAL_STILL_WAITING,
  // Anyone, whatever their role, can be asked to approve.
  NotificationType.APPROVAL_REQUESTED,
  NotificationType.APPROVAL_REMINDER,
  NotificationType.APPROVAL_ESCALATED,
  NotificationType.APPROVAL_WITHDRAWN,
  NotificationType.APPROVAL_DECIDED,
  NotificationType.APPROVED_TICKET_DECLINED,
  NotificationType.APPROVAL_ADMIN_APPROVED,
  NotificationType.APPROVAL_ADMIN_SKIPPED,
  NotificationType.APPROVAL_ADMIN_ACTED,
  NotificationType.APPROVAL_QUESTION,
  NotificationType.APPROVAL_QUESTION_REMINDER,
  NotificationType.APPROVAL_ANSWERED,
];

const managerTypes: NotificationType[] = [
  NotificationType.LOW_RATING,
  NotificationType.SLA_BREACHED,
  NotificationType.TICKET_REACHED_TEAM,
  NotificationType.SUBTASK_REACHED_TEAM,
  NotificationType.ARTICLE_NOT_USEFUL,
  NotificationType.ARTICLE_NEEDS_PERSON,
  NotificationType.ARTICLE_READY,
];

/** Notification types a person in this role can switch email on or off for. */
export function notificationTypesForRole(role: UserRole): NotificationType[] {
  if (role !== UserRole.AGENT && role !== UserRole.MANAGER)
    return requesterTypes;
  return Object.values(NotificationType).filter(
    (type) =>
      !IN_APP_ONLY_TYPES.includes(type) &&
      !ALWAYS_EMAILED_TYPES.includes(type) &&
      (!managerTypes.includes(type) || role === UserRole.MANAGER),
  );
}

/** Email is on unless the user turned it off for that type. */
export const EMAIL_ENABLED_BY_DEFAULT = true;
