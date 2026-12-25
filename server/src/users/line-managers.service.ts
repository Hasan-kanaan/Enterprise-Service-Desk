import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  LineManagerType,
  Prisma,
  UserRole,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  assertChangeableAccount,
  lockUser,
  requireActiveActor,
  serializable,
} from '../prisma/transactions';
import { recordAudit } from '../audit/audit';
import { notify } from '../notifications/notification-events';
import { manageableRoles } from './account-authority';
import {
  MAX_SECONDARY_LINE_MANAGERS,
  UpdateLineManagersDto,
} from './dto/update-line-managers.dto';

type Db = Prisma.TransactionClient;
type Actor = {
  id: number;
  role: UserRole;
  sessionVersion: number;
  sid: string;
};

/**
 * Every write to the reporting lines takes this transaction-scoped lock, so
 * two administrators can't each add half of a loop at the same moment.
 */
const LINE_MANAGER_LOCK_KEY = 7_405_311;

/** How many names a deactivation result lists; the count is always exact. */
const AFFECTED_PEOPLE_SHOWN = 20;

const personSelect = {
  id: true,
  displayName: true,
  email: true,
  role: true,
  status: true,
  jobTitle: true,
} satisfies Prisma.UserSelect;

type Person = Prisma.UserGetPayload<{ select: typeof personSelect }>;
export type LineManagersView = { primary: Person | null; secondary: Person[] };

export async function lockLineManagerGraph(db: Db) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${LINE_MANAGER_LOCK_KEY})`;
}

/**
 * Walks up the primary chain from `managerId`. If it reaches `userId`, making
 * `managerId` the primary line manager of `userId` would close a loop; the
 * result is that chain, starting at `managerId` and ending at `userId`.
 * Secondary links are ignored: only escalation walks upward, along primaries.
 */
export async function findPrimaryLoop(
  db: Db,
  userId: number,
  managerId: number,
): Promise<number[] | null> {
  if (userId === managerId) return [userId];
  const rows = await db.$queryRaw<{ path: number[] }[]>`
    WITH RECURSIVE chain(id, path) AS (
      SELECT ${managerId}::int, ARRAY[${managerId}::int]
      UNION ALL
      SELECT l."managerId", chain.path || l."managerId"
      FROM "UserLineManager" l
      JOIN chain ON l."userId" = chain.id
      WHERE l."type" = 'PRIMARY'
        AND chain.id <> ${userId}
        AND NOT (l."managerId" = ANY(chain.path))
    )
    SELECT path FROM chain WHERE id = ${userId} LIMIT 1`;
  return rows[0]?.path ?? null;
}

/** Active people whose line manager (primary or secondary) is this person. */
export async function peopleReportingTo(db: Db, managerId: number) {
  const where: Prisma.UserWhereInput = {
    status: 'ACTIVE',
    lineManagers: { some: { managerId } },
  };
  // One query at a time: a transaction runs on a single connection.
  const count = await db.user.count({ where });
  const people = await db.user.findMany({
    where,
    select: { id: true, displayName: true },
    orderBy: { displayName: 'asc' },
    take: AFFECTED_PEOPLE_SHOWN,
  });
  return { count, people };
}

type Link = { id: number; managerId: number; type: LineManagerType };

/** Primary and additional line managers by name, for audit rows. */
async function namesOf(db: Db, userId: number) {
  const links = await db.userLineManager.findMany({
    where: { userId },
    select: { type: true, manager: { select: { displayName: true } } },
    orderBy: [{ manager: { displayName: 'asc' } }, { id: 'asc' }],
  });
  return {
    primaryLineManager:
      links.find((l) => l.type === 'PRIMARY')?.manager.displayName ?? null,
    additionalLineManagers: links
      .filter((l) => l.type === 'SECONDARY')
      .map((l) => l.manager.displayName),
  };
}

/** Which stored links go, change type or are new for a wanted set. */
export function diffLineManagers<L extends Link>(
  current: L[],
  wanted: Map<number, LineManagerType>,
) {
  const removed = current.filter((l) => !wanted.has(l.managerId));
  const retyped = current.filter(
    (l) => wanted.has(l.managerId) && wanted.get(l.managerId) !== l.type,
  );
  const added = [...wanted.keys()].filter(
    (id) => !current.some((l) => l.managerId === id),
  );
  return {
    removed,
    retyped,
    added,
    changed: removed.length + retyped.length + added.length > 0,
  };
}

/**
 * Makes someone's stored line managers match `wanted` (manager id → type),
 * audits the change and, for an existing account, tells them in the app.
 * The caller has validated the set, checked loops and holds the reporting
 * line lock. Returns whether anything changed.
 */
export async function writeLineManagerSet(
  db: Db,
  input: {
    userId: number;
    userLabel: string;
    current: Link[];
    wanted: Map<number, LineManagerType>;
    actorId: number;
    notifyPerson: boolean;
  },
) {
  const { userId, current, wanted } = input;
  const { removed, retyped, added, changed } = diffLineManagers(
    current,
    wanted,
  );
  if (!changed) return false;
  const before = await namesOf(db, userId);
  if (removed.length)
    await db.userLineManager.deleteMany({
      where: { id: { in: removed.map((l) => l.id) } },
    });
  // Demote before promoting, so the one-primary index never sees two.
  const order = [
    ...retyped.filter((l) => l.type === 'PRIMARY'),
    ...retyped.filter((l) => l.type !== 'PRIMARY'),
  ];
  for (const link of order)
    await db.userLineManager.update({
      where: { id: link.id },
      data: { type: wanted.get(link.managerId) },
    });
  if (added.length)
    await db.userLineManager.createMany({
      data: added.map((managerId) => ({
        userId,
        managerId,
        type: wanted.get(managerId)!,
        createdById: input.actorId,
      })),
    });
  await recordAudit(db, {
    action: 'account.line_managers_changed',
    entityType: 'User',
    entityId: userId,
    entityLabel: input.userLabel,
    before,
    after: await namesOf(db, userId),
  });
  if (input.notifyPerson)
    await notify(db, [userId], {
      type: 'LINE_MANAGERS_CHANGED',
      actorUserId: input.actorId,
    });
  return true;
}

@Injectable()
export class LineManagersService {
  constructor(private readonly prisma: PrismaService) {}

  private async view(db: Db, userId: number): Promise<LineManagersView> {
    const links = await db.userLineManager.findMany({
      where: { userId },
      select: { type: true, manager: { select: personSelect } },
      orderBy: [{ manager: { displayName: 'asc' } }, { id: 'asc' }],
    });
    return {
      primary: links.find((l) => l.type === 'PRIMARY')?.manager ?? null,
      secondary: links
        .filter((l) => l.type === 'SECONDARY')
        .map((l) => l.manager),
    };
  }

  /**
   * Administrators read anyone's line managers, and how many active people
   * have this person as theirs (shown before deactivating them, QA m12).
   */
  async forUser(targetId: number) {
    return this.prisma.$transaction(async (db) => {
      const target = await db.user.findUnique({
        where: { id: targetId },
        select: { id: true },
      });
      if (!target) throw new NotFoundException('User not found');
      const view = await this.view(db, targetId);
      const reports = await db.user.count({
        where: {
          status: 'ACTIVE',
          lineManagers: { some: { managerId: targetId } },
        },
      });
      return { ...view, reports };
    });
  }

  /** Everyone reads their own line managers, and nobody else's. */
  async own(userId: number) {
    return this.prisma.$transaction((db) => this.view(db, userId));
  }

  async replace(actor: Actor, targetId: number, dto: UpdateLineManagersDto) {
    const primaryId = dto.primaryId ?? null;
    const secondaryIds = [...new Set(dto.secondaryIds)];
    if (secondaryIds.length > MAX_SECONDARY_LINE_MANAGERS)
      throw new BadRequestException(
        `A person can have at most ${MAX_SECONDARY_LINE_MANAGERS} additional line managers.`,
      );
    if (primaryId !== null && secondaryIds.includes(primaryId))
      throw new BadRequestException(
        'The same person cannot be both the primary and an additional line manager.',
      );
    if (primaryId === targetId || secondaryIds.includes(targetId))
      throw new BadRequestException('Nobody can be their own line manager.');

    return serializable(this.prisma, async (db) => {
      for (const id of [...new Set([actor.id, targetId])].sort((a, b) => a - b))
        await lockUser(db, id);
      await requireActiveActor(db, actor);
      await db.$queryRaw`SELECT id FROM "UserSession" WHERE id = ${actor.sid} FOR SHARE`;
      if (
        !(await db.userSession.findFirst({
          where: { id: actor.sid, userId: actor.id, revokedAt: null },
          select: { id: true },
        }))
      )
        throw new UnauthorizedException(
          'Account or session is no longer active',
        );
      const target = assertChangeableAccount(
        await db.user.findUnique({
          where: { id: targetId },
          select: {
            id: true,
            displayName: true,
            role: true,
            erasedAt: true,
            systemAccount: true,
          },
        }),
      );
      if (!target) throw new NotFoundException('User not found');
      if (!manageableRoles(actor.role).includes(target.role))
        throw new ForbiddenException(
          "You can't change the line managers of this account.",
        );
      await lockLineManagerGraph(db);

      const current = await db.userLineManager.findMany({
        where: { userId: targetId },
        select: { id: true, managerId: true, type: true },
      });
      const wanted = new Map<number, LineManagerType>([
        ...secondaryIds.map((id) => [id, 'SECONDARY'] as const),
        ...(primaryId !== null ? [[primaryId, 'PRIMARY'] as const] : []),
      ]);
      const unchanged = (managerId: number) =>
        current.some(
          (l) => l.managerId === managerId && l.type === wanted.get(managerId),
        );

      const ids = [...wanted.keys()];
      const people = ids.length
        ? await db.user.findMany({
            where: { id: { in: ids } },
            select: {
              id: true,
              status: true,
              erasedAt: true,
              systemAccount: true,
            },
          })
        : [];
      if (people.length !== ids.length)
        throw new NotFoundException('Line manager not found');
      people.forEach(assertChangeableAccount);
      // A link that stays as it is may point at someone since deactivated
      // (that's what the "line manager inactive" flag is for); new or changed
      // links must point at an active account.
      if (people.some((p) => p.status !== 'ACTIVE' && !unchanged(p.id)))
        throw new BadRequestException('Line managers must be active accounts.');

      const currentPrimary =
        current.find((l) => l.type === 'PRIMARY')?.managerId ?? null;
      if (primaryId !== null && primaryId !== currentPrimary) {
        const loop = await findPrimaryLoop(db, targetId, primaryId);
        if (loop) {
          const named = await db.user.findMany({
            where: { id: { in: loop } },
            select: { id: true, displayName: true },
          });
          const name = new Map(named.map((p) => [p.id, p.displayName]));
          const chain = [targetId, ...loop].map((id) => name.get(id) ?? '?');
          throw new ConflictException(
            `This would create a loop: ${chain.join(' → ')}.`,
          );
        }
      }

      await writeLineManagerSet(db, {
        userId: targetId,
        userLabel: target.displayName,
        current,
        wanted,
        actorId: actor.id,
        notifyPerson: true,
      });
      return this.view(db, targetId);
    });
  }
}
