import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  DEFAULT_DATABASE_POOL_SIZE,
  PrismaService,
  databasePoolSize,
} from './prisma.service';
import {
  CONFLICT_ATTEMPTS,
  TICKET_BUSY_RETRY_AFTER_SECONDS,
  TICKET_LOCK_WAIT_MS,
  lockedTicketWrite,
  serializable,
} from './transactions';
import {
  DatabaseBusyException,
  TICKET_BUSY_MESSAGE,
} from './database-busy.exception';

const known = (code: string, originalCode?: string) =>
  new Prisma.PrismaClientKnownRequestError('failed', {
    code,
    clientVersion: 'test',
    meta: originalCode
      ? { driverAdapterError: { cause: { originalCode } } }
      : undefined,
  });

function fakePrisma(failures: Error[], rows: unknown[] = [{ id: 1 }]) {
  const db = {
    $queryRaw: jest.fn().mockResolvedValue(rows),
    $executeRawUnsafe: jest.fn().mockResolvedValue(0),
  };
  const $transaction = jest.fn(
    async (
      action: (db: unknown) => Promise<unknown>,
      options: { isolationLevel: string },
    ) => {
      void options;
      const result = await action(db);
      const failure = failures.shift();
      if (failure) throw failure;
      return result;
    },
  );
  return {
    prisma: { $transaction } as unknown as PrismaService,
    $transaction,
    db,
  };
}

describe('serializable', () => {
  it('retries a serialization failure and returns the later result', async () => {
    const { prisma, $transaction } = fakePrisma([known('P2034')]);
    let runs = 0;
    await expect(
      serializable(prisma, () => Promise.resolve(++runs), { retry: true }),
    ).resolves.toBe(2);
    expect($transaction).toHaveBeenCalledTimes(2);
  });

  it('retries a conflict the database reports while committing', async () => {
    const atCommit = Object.assign(new Error('TransactionWriteConflict'), {
      name: 'DriverAdapterError',
      cause: { kind: 'TransactionWriteConflict' },
    });
    const { prisma, $transaction } = fakePrisma([atCommit]);
    await expect(
      serializable(prisma, () => Promise.resolve('ok'), { retry: true }),
    ).resolves.toBe('ok');
    expect($transaction).toHaveBeenCalledTimes(2);
    await expect(
      serializable(fakePrisma([atCommit]).prisma, () => Promise.resolve('ok')),
    ).rejects.toBeInstanceOf(ConflictException);
    const other = Object.assign(new Error('TooManyConnections'), {
      name: 'DriverAdapterError',
      cause: { kind: 'TooManyConnections' },
    });
    await expect(
      serializable(fakePrisma([other]).prisma, () => Promise.resolve('ok'), {
        retry: true,
      }),
    ).rejects.toBe(other);
  });

  it.each(['40001', '40P01'])('retries raw query failure %s', async (state) => {
    const { prisma, $transaction } = fakePrisma([known('P2010', state)]);
    await expect(
      serializable(prisma, () => Promise.resolve('ok'), { retry: true }),
    ).resolves.toBe('ok');
    expect($transaction).toHaveBeenCalledTimes(2);
  });

  it('gives a conflict after the last attempt', async () => {
    const { prisma, $transaction } = fakePrisma(
      Array.from({ length: CONFLICT_ATTEMPTS }, () => known('P2034')),
    );
    await expect(
      serializable(prisma, () => Promise.resolve('ok'), { retry: true }),
    ).rejects.toThrow(
      new ConflictException(
        'Data changed concurrently; reload before retrying',
      ),
    );
    expect($transaction).toHaveBeenCalledTimes(CONFLICT_ATTEMPTS);
  });

  it('does not retry other errors', async () => {
    const { prisma, $transaction } = fakePrisma([known('P2002')]);
    await expect(
      serializable(prisma, () => Promise.resolve('ok'), { retry: true }),
    ).rejects.toMatchObject({
      code: 'P2002',
    });
    expect($transaction).toHaveBeenCalledTimes(1);
  });

  it('keeps per-attempt state from leaking into the committed attempt', async () => {
    const { prisma } = fakePrisma([known('P2034')]);
    const applied: string[] = [];
    let attempt = 0;
    const result = await serializable(
      prisma,
      () => {
        const cleanup = [`file-${++attempt}`];
        return Promise.resolve({ cleanup });
      },
      { retry: true },
    );
    applied.push(...result.cleanup);
    expect(applied).toEqual(['file-2']);
  });
});

describe('serializable without the retry opt-in', () => {
  it('answers a serialization failure with a conflict on the first attempt', async () => {
    const { prisma, $transaction } = fakePrisma([known('P2034')]);
    await expect(
      serializable(prisma, () => Promise.resolve('ok')),
    ).rejects.toThrow(
      new ConflictException(
        'Data changed concurrently; reload before retrying',
      ),
    );
    expect($transaction).toHaveBeenCalledTimes(1);
  });

  it('does not retry a deadlock either', async () => {
    const { prisma, $transaction } = fakePrisma([known('P2010', '40P01')]);
    await expect(
      serializable(prisma, () => Promise.resolve('ok'), { retry: false }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect($transaction).toHaveBeenCalledTimes(1);
  });
});

describe('lockedTicketWrite', () => {
  it('locks the ticket at read committed and retries a deadlock', async () => {
    const { prisma, $transaction } = fakePrisma([known('P2010', '40P01')]);
    await expect(
      lockedTicketWrite(prisma, 7, () => Promise.resolve('saved')),
    ).resolves.toBe('saved');
    expect($transaction).toHaveBeenCalledTimes(2);
    expect($transaction.mock.calls[0][1]).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: TICKET_LOCK_WAIT_MS,
      timeout: 4 * TICKET_LOCK_WAIT_MS + 5_000,
    });
  });

  it('reports a missing ticket', async () => {
    const { prisma } = fakePrisma([], []);
    await expect(
      lockedTicketWrite(prisma, 7, () => Promise.resolve('saved')),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('lockedTicketWrite when the ticket is busy', () => {
  const lockTimeout = new Prisma.PrismaClientUnknownRequestError(
    'Raw query failed. Code: `55P03`. Message: `canceling statement due to lock timeout`',
    { clientVersion: 'test' },
  );

  it('sets the lock wait limit before locking the ticket', async () => {
    const { prisma, db } = fakePrisma([]);
    await lockedTicketWrite(prisma, 7, () => Promise.resolve('saved'));
    expect(db.$executeRawUnsafe).toHaveBeenCalledWith(
      `SET LOCAL lock_timeout = '${TICKET_LOCK_WAIT_MS}ms'`,
    );
    expect(db.$executeRawUnsafe.mock.invocationCallOrder[0]).toBeLessThan(
      db.$queryRaw.mock.invocationCallOrder[0],
    );
  });

  it.each([
    ['a lock timeout', lockTimeout],
    ['a lock timeout reported by the adapter', known('P2010', '55P03')],
    ['no free connection', known('P2024')],
    ['a transaction that could not start', known('P2028')],
  ])('answers %s with 503 busy and Retry-After, once', async (_, failure) => {
    const { prisma, $transaction } = fakePrisma([failure]);
    const error = await lockedTicketWrite(prisma, 7, () =>
      Promise.resolve('saved'),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DatabaseBusyException);
    expect((error as DatabaseBusyException).getStatus()).toBe(503);
    expect((error as DatabaseBusyException).retryAfter).toBe(
      TICKET_BUSY_RETRY_AFTER_SECONDS,
    );
    expect((error as DatabaseBusyException).getResponse()).toMatchObject({
      message: TICKET_BUSY_MESSAGE,
    });
    expect($transaction).toHaveBeenCalledTimes(1);
  });

  it('passes other failures through unchanged', async () => {
    const other = new Error('boom');
    const { prisma } = fakePrisma([other]);
    await expect(
      lockedTicketWrite(prisma, 7, () => Promise.resolve('saved')),
    ).rejects.toBe(other);
  });
});

describe('databasePoolSize', () => {
  it('defaults to 20 when unset or blank', () => {
    expect(databasePoolSize(undefined)).toBe(DEFAULT_DATABASE_POOL_SIZE);
    expect(databasePoolSize('  ')).toBe(20);
  });

  it('accepts a whole number from 2 to 200', () => {
    expect(databasePoolSize('2')).toBe(2);
    expect(databasePoolSize('200')).toBe(200);
  });

  it.each(['1', '201', '12.5', 'ten', '-3'])('refuses %s', (value) => {
    expect(() => databasePoolSize(value)).toThrow(
      'DATABASE_POOL_SIZE must be a whole number from 2 to 200',
    );
  });
});
