import { signalNotificationsChanged } from './notification-signal';
import { NOTIFICATION_EMAIL_DELAY_MS } from './notification-email.config';
import {
  NotificationType,
  Prisma,
  UserRole,
} from '../../generated/prisma/client';

type Database = Prisma.TransactionClient;
type Event = {
  type: NotificationType;
  /** null for system-generated notifications such as reminders. */
  actorUserId: number | null;
  ticketId: number;
  subtaskId?: number;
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
  const emailed = created.filter((n) => !optedOut.has(n.recipientUserId));
  if (emailed.length) {
    const nextAttemptAt = new Date(Date.now() + NOTIFICATION_EMAIL_DELAY_MS);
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

export async function supportRecipients(
  db: Database,
  ticketId: number,
  includeCollaborators: boolean,
): Promise<number[]> {
  await db.$queryRaw`SELECT id FROM "Team" WHERE id = (SELECT "assignedTeamId" FROM "Ticket" WHERE id = ${ticketId}) FOR SHARE`;
  const ticket = await db.ticket.findUniqueOrThrow({
    where: { id: ticketId },
    select: {
      assignedManagerId: true,
      assignedAgentId: true,
      assignedTeam: { select: { teamLeadId: true } },
      workCycles: {
        orderBy: { sequenceNumber: 'desc' },
        take: 1,
        select: { id: true, outcome: true },
      },
    },
  });
  const cycle = ticket.workCycles[0];
  const collaborators =
    includeCollaborators && cycle?.outcome === null
      ? await db.subtask.findMany({
          where: {
            ticketId,
            createdInCycleId: cycle.id,
            assignedAgentId: { not: null },
          },
          select: { assignedAgentId: true },
        })
      : [];
  const agentIds = [
    ticket.assignedAgentId,
    ticket.assignedTeam?.teamLeadId,
    ...collaborators.map((s) => s.assignedAgentId),
  ].filter((id): id is number => id != null);
  const people = await db.user.findMany({
    where: {
      status: 'ACTIVE',
      OR: [
        { id: ticket.assignedManagerId ?? -1, role: UserRole.MANAGER },
        { id: { in: agentIds }, role: UserRole.AGENT },
      ],
    },
    select: { id: true },
  });
  return people.map((p) => p.id);
}
