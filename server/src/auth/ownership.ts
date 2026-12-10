import type { Prisma } from '../../generated/prisma/client';
import { clearMfa } from './mfa/mfa-requirement';

type Db = Prisma.TransactionClient;

/**
 * Hands the super admin role from one account to another inside the
 * caller's transaction, so there is always exactly one super admin: the
 * current one (if any) becomes an admin first, then the new one is promoted.
 *
 * The new super admin is signed out everywhere. The previous one is signed
 * out everywhere too, except `keepSessionId` (the session that made the
 * transfer, which carries on as an admin).
 */
export async function swapSuperAdmin(
  db: Db,
  {
    fromId,
    toId,
    keepSessionId,
    resetTargetMfa = false,
  }: {
    fromId: number | null;
    toId: number;
    keepSessionId?: string;
    resetTargetMfa?: boolean;
  },
) {
  const now = new Date();
  // Both rows, in id order, so two transfers can't interleave or deadlock.
  const ids = [...new Set([fromId ?? toId, toId])].sort((a, b) => a - b);
  for (const id of ids)
    await db.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
  const rows = await db.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, role: true },
  });
  const roleOf = (id: number) => rows.find((row) => row.id === id)?.role;
  if (fromId !== null && roleOf(fromId) !== 'SUPER_ADMIN')
    throw new Error('The account handing over is no longer the super admin');
  if (fromId === toId || roleOf(toId) === 'SUPER_ADMIN')
    throw new Error('That account is already the super admin');
  if (fromId !== null) {
    await db.user.update({
      where: { id: fromId },
      data: {
        role: 'ADMIN',
        ...(keepSessionId ? {} : { sessionVersion: { increment: 1 } }),
      },
    });
    await signOut(db, fromId, now, keepSessionId);
  }
  await db.user.update({
    where: { id: toId },
    data: { role: 'SUPER_ADMIN', sessionVersion: { increment: 1 } },
  });
  await signOut(db, toId, now);
  if (resetTargetMfa) await clearMfa(db, toId);
}

async function signOut(db: Db, userId: number, now: Date, keep?: string) {
  const other = keep ? { NOT: { id: keep } } : {};
  await db.userSession.updateMany({
    where: { userId, revokedAt: null, ...other },
    data: { revokedAt: now },
  });
  await db.refreshToken.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(keep
        ? { OR: [{ sessionId: null }, { NOT: { sessionId: keep } }] }
        : {}),
    },
    data: { revokedAt: now },
  });
  await db.accountActionToken.updateMany({
    where: { userId, usedAt: null, revokedAt: null },
    data: { revokedAt: now },
  });
}
