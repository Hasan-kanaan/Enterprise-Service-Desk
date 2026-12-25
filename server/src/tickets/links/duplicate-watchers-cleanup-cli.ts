import { Logger } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { recordAudit } from '../../audit/audit';
import { PrismaService } from '../../prisma/prisma.service';

export const LINK_WINDOW_SECONDS = 5;

export type WatcherMatch = {
  ticketId: number;
  userId: number;
  duplicateTicketId: number;
  addedById: number | null;
  watcherCreatedAt: Date;
  reason: string;
};

type Output = (line: string) => void;

export function parseCleanupArgs(argv: string[]) {
  if (argv.length === 0) return { apply: false };
  if (argv.length === 1 && argv[0] === '--apply') return { apply: true };
  throw new Error('Usage: duplicate-watchers:cleanup [--apply]');
}

export async function findDuplicateWatchers(
  db: Pick<PrismaService, '$queryRaw'> | Prisma.TransactionClient,
  scope?: number[],
) {
  const only = scope?.length
    ? Prisma.sql`AND w."ticketId" IN (${Prisma.join(scope)})`
    : Prisma.empty;
  const certain = await db.$queryRaw<WatcherMatch[]>`
    SELECT DISTINCT ON (w."ticketId", w."userId")
      w."ticketId", w."userId", d.id AS "duplicateTicketId",
      w."addedById", w."createdAt" AS "watcherCreatedAt",
      'link and watcher written together' AS reason
    FROM "TicketWatcher" w
    JOIN "Ticket" o ON o.id = w."ticketId"
    JOIN "Ticket" d ON d."mergedIntoId" = w."ticketId" AND d."requesterId" = w."userId"
    JOIN "TicketWorkCycle" c ON c."ticketId" = d.id
      AND c."closeSource" = 'DUPLICATE'
      AND c."closedById" = d."mergedById"
      AND c."closedAt" BETWEEN d."mergedAt" AND w."createdAt"
    WHERE w."addedById" = d."mergedById"
      AND o."requesterId" <> w."userId"
      AND w."createdAt" >= d."mergedAt"
      AND w."createdAt" <= d."mergedAt" + make_interval(secs => ${LINK_WINDOW_SECONDS})
      AND NOT EXISTS (
        SELECT 1 FROM "Notification" n
        WHERE n."recipientUserId" = w."userId"
          AND n."ticketId" = w."ticketId"
          AND n.type = 'WATCHER_ADDED'
      )
      ${only}
    ORDER BY w."ticketId", w."userId", d.id`;
  const known = new Set(certain.map((m) => `${m.ticketId}:${m.userId}`));
  const near = await db.$queryRaw<WatcherMatch[]>`
    SELECT DISTINCT ON (w."ticketId", w."userId")
      w."ticketId", w."userId", d.id AS "duplicateTicketId",
      w."addedById", w."createdAt" AS "watcherCreatedAt",
      CASE WHEN d."mergedIntoId" IS DISTINCT FROM w."ticketId"
        THEN 'closed as a duplicate, but the link is gone'
        ELSE 'linked as a duplicate, but not written together with the link'
      END AS reason
    FROM "TicketWatcher" w
    JOIN "Ticket" d ON d."requesterId" = w."userId" AND d.id <> w."ticketId"
    WHERE (
      d."mergedIntoId" = w."ticketId"
      OR EXISTS (
        SELECT 1 FROM "TicketWorkCycle" c
        WHERE c."ticketId" = d.id
          AND c."closeSource" = 'DUPLICATE'
          AND c."closedById" = w."addedById"
          AND w."createdAt" BETWEEN c."closedAt" - make_interval(secs => ${LINK_WINDOW_SECONDS})
            AND c."closedAt" + make_interval(secs => ${LINK_WINDOW_SECONDS})
      )
    )
    ${only}
    ORDER BY w."ticketId", w."userId", d."mergedIntoId" IS DISTINCT FROM w."ticketId", d.id`;
  return {
    certain,
    uncertain: near.filter((m) => !known.has(`${m.ticketId}:${m.userId}`)),
  };
}

const describeMatch = (m: WatcherMatch) =>
  `ticket #${m.ticketId}: user ${m.userId} (requester of #${m.duplicateTicketId}), added ${m.watcherCreatedAt.toISOString()} by user ${m.addedById ?? 'unknown'}: ${m.reason}`;

export async function cleanupDuplicateWatchers({
  prisma,
  apply,
  out,
  scope,
}: {
  prisma: PrismaService;
  apply: boolean;
  out: Output;
  scope?: number[];
}) {
  const { certain, uncertain } = await findDuplicateWatchers(prisma, scope);
  out(
    `${certain.length} watcher${certain.length === 1 ? '' : 's'} added by a duplicate link${apply ? '' : ' (dry run: nothing is changed)'}:`,
  );
  certain.forEach((m) => out(`  ${describeMatch(m)}`));
  out(
    `${uncertain.length} possible match${uncertain.length === 1 ? '' : 'es'} left in place for a person to check:`,
  );
  uncertain.forEach((m) => out(`  ${describeMatch(m)}`));
  if (!apply) {
    if (certain.length) out('Run again with --apply to remove them.');
    return { removed: 0, certain, uncertain };
  }
  let removed = 0;
  for (const match of certain) {
    const done = await prisma.$transaction(
      async (db) => {
        await db.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${match.ticketId} FOR UPDATE`;
        const still = await findDuplicateWatchers(db, [match.ticketId]);
        if (
          !still.certain.some(
            (m) => m.ticketId === match.ticketId && m.userId === match.userId,
          )
        )
          return false;
        await db.ticketWatcher.delete({
          where: {
            ticketId_userId: { ticketId: match.ticketId, userId: match.userId },
          },
        });
        const notifications = await db.notification.deleteMany({
          where: {
            recipientUserId: match.userId,
            ticketId: match.ticketId,
            watching: true,
          },
        });
        await recordAudit(db, {
          action: 'ticket.duplicate_watcher_removed',
          entityType: 'Ticket',
          entityId: match.ticketId,
          actor: null,
          details: {
            source: 'duplicate watcher cleanup',
            userId: match.userId,
            duplicateTicketId: match.duplicateTicketId,
            addedById: match.addedById,
            watcherCreatedAt: match.watcherCreatedAt,
            notificationsRemoved: notifications.count,
          },
        });
        return true;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    if (done) removed++;
  }
  out(`Removed ${removed}, each with an audit entry.`);
  return { removed, certain, uncertain };
}

async function main() {
  Logger.overrideLogger(['error', 'warn']);
  const { apply } = parseCleanupArgs(process.argv.slice(2));
  const prisma = new PrismaService();
  try {
    await cleanupDuplicateWatchers({
      prisma,
      apply,
      out: (line) => console.log(line),
    });
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

if (require.main === module)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
