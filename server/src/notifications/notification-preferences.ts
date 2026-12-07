import { NotificationType, UserRole } from '../../generated/prisma/client';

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

/** Notification types a person in this role can receive. */
export function notificationTypesForRole(role: UserRole): NotificationType[] {
  if (role === UserRole.EMPLOYEE) return requesterTypes;
  return Object.values(NotificationType).filter(
    (type) => type !== NotificationType.LOW_RATING || role === UserRole.MANAGER,
  );
}

/** Email is on unless the user turned it off for that type. */
export const EMAIL_ENABLED_BY_DEFAULT = true;
