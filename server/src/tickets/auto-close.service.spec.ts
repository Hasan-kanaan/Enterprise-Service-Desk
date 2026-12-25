import {
  AutoCloseService,
  AUTO_CLOSE_MAX_BATCHES,
  AUTO_CLOSE_BATCH_SIZE,
} from './auto-close.service';
import {
  AutoCloseScheduler,
  AUTO_CLOSE_SWEEP_INTERVAL_MS,
} from './auto-close.scheduler';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import {
  autoCloseAfterMs,
  autoCloseAt,
  waitingAutoCloseAt,
} from './auto-close.config';
import { Logger } from '@nestjs/common';
import { resetWorkerRuns, workerRunStates } from '../observability/worker-runs';
import {
  SETTINGS_DEFAULTS,
  setRuntimeSettings,
} from '../settings/runtime-settings';

describe('Auto-close bounds and stale candidates', () => {
  const now = new Date('2030-01-10T12:00:00Z');
  function setup(ticket: object | null, full = false) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue(
        Array.from({ length: full ? AUTO_CLOSE_BATCH_SIZE : 1 }, (_, id) => ({
          id,
        })),
      ),
      ticket: {
        findUnique: jest.fn().mockResolvedValue(ticket),
        update: jest.fn(),
      },
      ticketWorkCycle: { update: jest.fn() },
      ticketLink: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const db = {
      $transaction: jest.fn((fn: (db: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    return {
      tx,
      db,
      service: new AutoCloseService(db as unknown as PrismaService),
    };
  }
  it.each([
    null,
    { status: 'IN_PROGRESS', resolvedAt: new Date('2000-01-01') },
    { status: 'RESOLVED', resolvedAt: now },
    { status: 'RESOLVED', resolvedAt: null },
    { status: 'RESOLVED', resolvedAt: new Date('2000-01-01') },
    {
      status: 'RESOLVED',
      resolvedAt: new Date('2000-01-01'),
      closingWarnedAt: new Date('2030-01-09T12:00:01Z'),
    },
    {
      status: 'RESOLVED',
      resolvedAt: new Date('2000-01-01'),
      closingWarnedAt: new Date('2030-01-01'),
      closingNotBefore: new Date('2030-01-10T12:00:01Z'),
    },
  ])(
    'skips a candidate whose current persisted state is no longer eligible',
    async (ticket) => {
      const { service, tx } = setup(ticket);
      expect(await service.runSweep(now)).toEqual({ closed: 0 });
      expect(tx.ticket.update).not.toHaveBeenCalled();
      expect(tx.ticketWorkCycle.update).not.toHaveBeenCalled();
    },
  );
  it('closes the ticket and its active work cycle together', async () => {
    const cycleId = 12;
    const resolvedAt = new Date('2030-01-07T12:00:00Z');
    const { service, tx } = setup({
      requesterId: 5,
      status: 'RESOLVED',
      resolvedAt,
      closingWarnedAt: new Date('2030-01-09T12:00:00Z'),
      workCycles: [
        {
          id: cycleId,
          outcome: 'RESOLVED',
          endedAt: resolvedAt,
          closedAt: null,
        },
      ],
    });

    expect(await service.runSweep(now)).toEqual({ closed: 1 });
    expect(tx.ticketWorkCycle.update).toHaveBeenCalledWith({
      where: { id: cycleId },
      data: {
        outcome: 'CLOSED',
        closedAt: now,
        closedById: null,
        closeSource: 'AUTO_TIMEOUT',
      },
    });
    expect(tx.ticket.update).toHaveBeenCalledWith({
      where: { id: 0 },
      data: { status: 'CLOSED', closedAt: now },
    });
  });
  it('caps total work even if every batch is full', async () => {
    const { service, db } = setup(null, true);
    await service.runSweep(now);
    expect(db.$transaction).toHaveBeenCalledTimes(AUTO_CLOSE_MAX_BATCHES);
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
      timeout: 30000,
    });
  });
  it('defers serialization conflicts without changing interactive conflict handling', async () => {
    const { service, db } = setup(null);
    db.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('conflict', {
        code: 'P2034',
        clientVersion: 'test',
      }),
    );
    expect(await service.runSweep(now)).toEqual({ closed: 0 });
  });
  it('derives presentation from current state and elapsed hours', () => {
    expect(autoCloseAt({ status: 'RESOLVED', resolvedAt: now })).toEqual(
      new Date('2030-01-13T12:00:00Z'),
    );
    expect(autoCloseAt({ status: 'IN_PROGRESS', resolvedAt: now })).toBeNull();
    expect(autoCloseAt({ status: 'CLOSED', resolvedAt: now })).toBeNull();
  });
});

describe('Auto-close scheduler', () => {
  afterEach(() => jest.useRealTimers());
  it('triggers every ten minutes, prevents local overlap and stops on shutdown', async () => {
    jest.useFakeTimers();
    let finish!: (value: { closed: number }) => void;
    const sweep = {
      runSweep: jest.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      ),
      runWaitingSweep: jest.fn().mockResolvedValue({ closed: 0 }),
    };
    const scheduler = new AutoCloseScheduler(
      sweep as unknown as AutoCloseService,
    );
    scheduler.onApplicationBootstrap();
    jest.advanceTimersByTime(AUTO_CLOSE_SWEEP_INTERVAL_MS * 2);
    expect(sweep.runSweep).toHaveBeenCalledTimes(1);
    finish({ closed: 0 });
    await scheduler.onModuleDestroy();
    jest.advanceTimersByTime(AUTO_CLOSE_SWEEP_INTERVAL_MS);
    expect(sweep.runSweep).toHaveBeenCalledTimes(1);
  });
  it('still closes waiting tickets and reports the run as failed when resolved tickets fail', async () => {
    resetWorkerRuns();
    const sweep = {
      runSweep: jest.fn().mockRejectedValue(new Error('resolved failed')),
      runWaitingSweep: jest.fn().mockResolvedValue({ closed: 1 }),
    };
    const scheduler = new AutoCloseScheduler(
      sweep as unknown as AutoCloseService,
    );
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    await scheduler.trigger();
    expect(sweep.runWaitingSweep).toHaveBeenCalledTimes(1);
    expect(workerRunStates().get('autoClose')).toMatchObject({
      consecutiveFailures: 1,
      lastSuccessAt: null,
    });
    resetWorkerRuns();
    jest.restoreAllMocks();
  });
});

describe('Auto-close configuration', () => {
  afterEach(() => setRuntimeSettings({ ...SETTINGS_DEFAULTS }));
  it('uses the super admin setting for the API deadline, without a restart', () => {
    setRuntimeSettings({ ...SETTINGS_DEFAULTS, autoCloseAfterHours: 48 });
    expect(autoCloseAfterMs()).toBe(48 * 3600000);
    expect(
      autoCloseAt({
        status: 'RESOLVED',
        resolvedAt: new Date('2030-01-01T12:00:00Z'),
      }),
    ).toEqual(new Date('2030-01-03T12:00:00Z'));
  });
  it('turns waiting auto-close off at 0 hours', () => {
    setRuntimeSettings({ ...SETTINGS_DEFAULTS, waitingAutoCloseAfterHours: 0 });
    expect(
      waitingAutoCloseAt({
        status: 'WAITING_FOR_EMPLOYEE',
        waitingSince: new Date(),
      }),
    ).toBeNull();
  });
});
