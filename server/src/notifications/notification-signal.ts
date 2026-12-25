import { Prisma } from '../../generated/prisma/client';

export const NOTIFICATIONS_CHANNEL = 'notifications_changed';
export const notificationChangeKinds = ['created', 'read'] as const;
export type NotificationChangeKind = (typeof notificationChangeKinds)[number];
export type NotificationChange = {
  userIds: number[];
  kind: NotificationChangeKind;
};

/**
 * Queues a Postgres NOTIFY for the listed recipients. Postgres delivers it
 * only when the surrounding transaction commits and drops it on rollback, so
 * live clients never hear about notifications that were not stored.
 */
export async function signalNotificationsChanged(
  db: Pick<Prisma.TransactionClient, '$executeRaw'>,
  userIds: number[],
  kind: NotificationChangeKind,
) {
  const unique = [...new Set(userIds)];
  if (!unique.length) return;
  const payload = JSON.stringify({ u: unique, k: kind });
  await db.$executeRaw`SELECT pg_notify(${NOTIFICATIONS_CHANNEL}, ${payload})`;
}

export function parseNotificationChange(
  payload: string | undefined,
): NotificationChange | null {
  if (!payload || payload.length > 8000) return null;
  try {
    const value: unknown = JSON.parse(payload);
    if (typeof value !== 'object' || value === null) return null;
    const { u, k } = value as { u?: unknown; k?: unknown };
    if (
      !Array.isArray(u) ||
      !u.every((id) => Number.isSafeInteger(id) && Number(id) > 0) ||
      !notificationChangeKinds.includes(k as NotificationChangeKind)
    )
      return null;
    return { userIds: u as number[], kind: k as NotificationChangeKind };
  } catch {
    return null;
  }
}
