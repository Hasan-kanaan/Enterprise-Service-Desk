import {
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaService } from './prisma.service';
import {
  DatabaseBusyException,
  TICKET_BUSY_MESSAGE,
} from './database-busy.exception';

export const operationalStatuses = [
  'NEW',
  'ASSIGNED',
  'IN_PROGRESS',
  'WAITING_FOR_EMPLOYEE',
  'BLOCKED',
] as const;

function conflictAtCommit(error: unknown) {
  if (!(error instanceof Error) || error.name !== 'DriverAdapterError')
    return false;
  const cause = error.cause as { kind?: string; originalCode?: string };
  return (
    cause?.kind === 'TransactionWriteConflict' ||
    cause?.originalCode === '40001' ||
    cause?.originalCode === '40P01'
  );
}

export function isSerializationConflict(error: unknown): boolean {
  if (conflictAtCommit(error)) return true;
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const adapter = error.meta?.driverAdapterError as
    { cause?: { originalCode?: string } } | undefined;
  const state = adapter?.cause?.originalCode ?? error.meta?.code;
  return (
    error.code === 'P2034' ||
    (error.code === 'P2010' && (state === '40001' || state === '40P01'))
  );
}

export const CONFLICT_ATTEMPTS = 3;

function pauseBeforeRetry(attempt: number) {
  const ms = 20 + Math.floor(Math.random() * 60 * attempt);
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function retryConflicts<T>(
  run: () => Promise<T>,
  attempts = CONFLICT_ATTEMPTS,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (!isSerializationConflict(error)) throw error;
      if (attempt >= attempts)
        throw new ConflictException(
          'Data changed concurrently; reload before retrying',
        );
      await pauseBeforeRetry(attempt);
    }
  }
}

export function serializable<T>(
  prisma: PrismaService,
  action: (db: Prisma.TransactionClient) => Promise<T>,
  options: { timeoutMs?: number; retry?: boolean; attempts?: number } = {},
): Promise<T> {
  return retryConflicts(
    () =>
      prisma.$transaction(action, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        ...(options.timeoutMs
          ? { timeout: options.timeoutMs, maxWait: 10_000 }
          : {}),
      }),
    options.attempts ?? (options.retry ? CONFLICT_ATTEMPTS : 1),
  );
}

export const TICKET_LOCK_WAIT_MS = 2_000;
export const TICKET_BUSY_RETRY_AFTER_SECONDS = 2;

function errorText(error: unknown): string {
  if (!(error instanceof Error)) return '';
  const meta =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? JSON.stringify(error.meta ?? {})
      : '';
  return `${error.message} ${meta}`;
}

export function isLockTimeout(error: unknown): boolean {
  return (
    (error instanceof Prisma.PrismaClientKnownRequestError ||
      error instanceof Prisma.PrismaClientUnknownRequestError) &&
    /55P03|lock timeout/i.test(errorText(error))
  );
}

export function isTransactionUnavailable(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === 'P2024' || error.code === 'P2028')
  );
}

export async function lockedTicketWrite<T>(
  prisma: PrismaService,
  ticketId: number,
  action: (db: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  try {
    return await retryConflicts(() =>
      prisma.$transaction(
        async (db) => {
          await db.$executeRawUnsafe(
            `SET LOCAL lock_timeout = '${TICKET_LOCK_WAIT_MS}ms'`,
          );
          const rows = await db.$queryRaw<
            Array<{ id: number }>
          >`SELECT id FROM "Ticket" WHERE id = ${ticketId} FOR UPDATE`;
          if (!rows.length) throw new NotFoundException('Ticket not found');
          return action(db);
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: TICKET_LOCK_WAIT_MS,
          timeout: 4 * TICKET_LOCK_WAIT_MS + 5_000,
        },
      ),
    );
  } catch (error) {
    if (isLockTimeout(error) || isTransactionUnavailable(error))
      throw new DatabaseBusyException(
        TICKET_BUSY_MESSAGE,
        TICKET_BUSY_RETRY_AFTER_SECONDS,
      );
    throw error;
  }
}

export async function lockUser(
  db: Prisma.TransactionClient,
  id: number,
  mode: 'update' | 'share' = 'update',
) {
  if (mode === 'share')
    await db.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR SHARE`;
  else await db.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
  return db.user.findUnique({ where: { id } });
}

export const READ_ONLY_ACCOUNT_MESSAGE =
  "This account was erased and can't be changed";

export function isReadOnlyAccount(user: {
  erasedAt: Date | null;
  systemAccount: string | null;
}) {
  return Boolean(user.erasedAt) || Boolean(user.systemAccount);
}

export function assertChangeableAccount<
  T extends { erasedAt: Date | null; systemAccount: string | null },
>(user: T | null): T | null {
  if (user && isReadOnlyAccount(user))
    throw new ConflictException(READ_ONLY_ACCOUNT_MESSAGE);
  return user;
}

export async function lockChangeableUser(
  db: Prisma.TransactionClient,
  id: number,
  mode: 'update' | 'share' = 'update',
) {
  return assertChangeableAccount(await lockUser(db, id, mode));
}

export function isReadOnlyAccountError(error: unknown): boolean {
  return (
    (error instanceof Prisma.PrismaClientKnownRequestError ||
      error instanceof Prisma.PrismaClientUnknownRequestError) &&
    /ESD01|This account was erased and can't be changed/.test(errorText(error))
  );
}

export async function requireActiveActor(
  db: Prisma.TransactionClient,
  actor: { id: number; role: UserRole; sessionVersion?: number },
  mode: 'update' | 'share' = 'update',
) {
  if (mode === 'share')
    await db.$queryRaw`SELECT id, set_config('esd.actor_id', id::text, true) FROM "User" WHERE id = ${actor.id} FOR SHARE`;
  else
    await db.$queryRaw`SELECT id, set_config('esd.actor_id', id::text, true) FROM "User" WHERE id = ${actor.id} FOR UPDATE`;
  const user = await db.user.findUnique({ where: { id: actor.id } });
  if (
    !user ||
    user.status !== 'ACTIVE' ||
    !user.activatedAt ||
    user.role !== actor.role ||
    (actor.sessionVersion !== undefined &&
      user.sessionVersion !== actor.sessionVersion)
  ) {
    throw new UnauthorizedException('Account or session is no longer active');
  }
  return user;
}
