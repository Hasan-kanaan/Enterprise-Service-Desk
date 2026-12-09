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
  NotificationType.WATCHER_ADDED,
  NotificationType.CLOSED_DUPLICATE,
];

const managerTypes: NotificationType[] = [
  NotificationType.LOW_RATING,
  NotificationType.SLA_ESCALATED,
];

/** Notification types a person in this role can switch email on or off for. */
export function notificationTypesForRole(role: UserRole): NotificationType[] {
  if (role === UserRole.EMPLOYEE) return requesterTypes;
  return Object.values(NotificationType).filter(
    (type) =>
      !IN_APP_ONLY_TYPES.includes(type) &&
      !ALWAYS_EMAILED_TYPES.includes(type) &&
      (!managerTypes.includes(type) || role === UserRole.MANAGER),
  );
}

/** Email is on unless the user turned it off for that type. */
export const EMAIL_ENABLED_BY_DEFAULT = true;
