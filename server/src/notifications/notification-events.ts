import { signalNotificationsChanged } from './notification-signal';
import { notificationEmailDelayMs } from './notification-email.config';
import { activeManagersOf, teamIdsOf } from '../tickets/ticket-ownership';
import {
  NotificationType,
  Prisma,
  UserRole,
} from '../../generated/prisma/client';

type Database = Prisma.TransactionClient;

/** Account-level notices: shown in the app, never emailed, no ticket. */
export const IN_APP_ONLY_TYPES: readonly NotificationType[] = [
  NotificationType.LINE_MANAGERS_CHANGED,
];
/**
 * Decisions the recipient must hear about: emailed whatever their settings say
 * and even if already read in the app. Not listed in email settings.
 */
export const ALWAYS_EMAILED_TYPES: readonly NotificationType[] = [
  NotificationType.TICKET_DECLINED,
  NotificationType.BACKUP_FAILED,
  NotificationType.DATA_EXPORT_REQUESTED,
];
type Event = {
  type: NotificationType;
  /** null for system-generated notifications such as reminders. */
  actorUserId: number | null;
  /** Absent for account-level and system notices (line managers, backups). */
  ticketId?: number;
  subtaskId?: number;
  /** Sent to followers of the ticket; worded for someone who is not the requester. */
  watching?: boolean;
  /** The export a DATA_EXPORT_REQUESTED alert is about. */
  dataExportId?: number;
  subjectUserId?: number;
};

export async function notify(
  db: Database,
  recipients: Array<number | null>,
  event: Event,
) {
  const ids = [
    ...new Set(
      recipients.filter(
        (id): id is number => id !== null && id !== event.actorUserId,
      ),
    ),
  ];
  if (!ids.length) return;
  await db.$queryRaw(
    Prisma.sql`SELECT id FROM "User" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE`,
  );
  const active = await db.user.findMany({
    where: {
      id: { in: ids },
      status: 'ACTIVE',
    },
    select: { id: true },
  });
  if (!active.length) return;
  const created = await db.notification.createManyAndReturn({
    data: active.map(({ id }) => ({ ...event, recipientUserId: id })),
    select: { id: true, recipientUserId: true },
  });
  const optedOut = new Set(
    (
      await db.notificationPreference.findMany({
        where: {
          userId: { in: active.map(({ id }) => id) },
          type: event.type,
          email: false,
        },
        select: { userId: true },
      })
    ).map(({ userId }) => userId),
  );
  const emailed = IN_APP_ONLY_TYPES.includes(event.type)
    ? []
    : ALWAYS_EMAILED_TYPES.includes(event.type)
      ? created
      : created.filter((n) => !optedOut.has(n.recipientUserId));
  if (emailed.length) {
    const nextAttemptAt = new Date(Date.now() + notificationEmailDelayMs());
    await db.notificationEmail.createMany({
      data: emailed.map((n) => ({ notificationId: n.id, nextAttemptAt })),
    });
  }
  await signalNotificationsChanged(
    db,
    active.map(({ id }) => id),
    'created',
  );
}

/**
 * Tell the ticket's watchers about a requester-facing update (a support reply,
 * waiting, resolved, reopened, closed). Skips the requester and the actor.
 */
export async function notifyWatchers(
  db: Database,
  event: Omit<Event, 'watching' | 'ticketId'> & {
    ticketId: number;
    requesterId: number;
  },
) {
  const { requesterId, ...rest } = event;
  const watchers = await db.ticketWatcher.findMany({
    where: { ticketId: event.ticketId, userId: { not: requesterId } },
    select: { userId: true },
  });
  if (watchers.length)
    await notify(
      db,
      watchers.map((w) => w.userId),
      { ...rest, watching: true },
    );
}

export async function workedOnAs(
  db: Database,
  ticketId: number,
): Promise<number> {
  const ticket = await db.ticket.findUniqueOrThrow({
    where: { id: ticketId },
    select: { mergedIntoId: true },
  });
  return ticket.mergedIntoId ?? ticketId;
}

export async function supportRecipients(
  db: Database,
  ticketId: number,
): Promise<number[]> {
  const ticket = await db.ticket.findUniqueOrThrow({
    where: { id: await workedOnAs(db, ticketId) },
    select: {
      assignedAgentId: true,
      assignedTeamId: true,
      workCycles: {
        orderBy: { sequenceNumber: 'desc' },
        take: 1,
        select: {
          subtasks: {
            where: { assignedAgentId: { not: null } },
            select: { assignedAgentId: true },
          },
        },
      },
    },
  });
  const agentIds = [
    ticket.assignedAgentId,
    ...(ticket.workCycles[0]?.subtasks ?? []).map((s) => s.assignedAgentId),
  ].filter((id): id is number => id !== null);
  const agents = agentIds.length
    ? await db.user.findMany({
        where: {
          id: { in: agentIds },
          status: 'ACTIVE',
          role: { in: [UserRole.AGENT, UserRole.MANAGER] },
        },
        select: { id: true },
      })
    : [];
  return agents.length
    ? agents.map(({ id }) => id)
    : activeManagersOf(db, [ticket.assignedTeamId]);
}

export async function notifyAllTeams(
  db: Database,
  event: Event & { ticketId: number },
) {
  await notify(
    db,
    await activeManagersOf(
      db,
      await teamIdsOf(db, await workedOnAs(db, event.ticketId)),
    ),
    event,
  );
}

export async function notifyTeam(
  db: Database,
  teamId: number | null,
  event: Event & { ticketId: number },
  except: number | null = null,
) {
  const managers = await activeManagersOf(db, [teamId]);
  await notify(
    db,
    managers.filter((id) => id !== except),
    event,
  );
}
