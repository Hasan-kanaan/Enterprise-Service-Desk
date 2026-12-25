import { changedFields, recordAudit } from './audit';
import { runWithContext } from '../observability/request-context';
import {
  workerStatus,
  STUCK_RUN_MS,
} from '../monitoring/system-health.service';

describe('audit change diff', () => {
  it('keeps only fields that changed and never secrets or timestamps', () => {
    expect(
      changedFields(
        {
          role: 'AGENT',
          displayName: 'Sara',
          password: 'old-hash',
          tokenHash: 'a',
          updatedAt: new Date(1),
          days: [1, 2],
        },
        {
          role: 'MANAGER',
          displayName: 'Sara',
          password: 'new-hash',
          tokenHash: 'b',
          updatedAt: new Date(2),
          days: [1, 2, 3],
        },
      ),
    ).toEqual({
      role: { from: 'AGENT', to: 'MANAGER' },
      days: { from: [1, 2], to: [1, 2, 3] },
    });
  });
});

describe('recordAudit', () => {
  const writer = () => {
    const rows: Record<string, unknown>[] = [];
    return {
      rows,
      db: {
        auditEvent: {
          create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
            rows.push(data);
            return Promise.resolve(data);
          }),
        },
      } as never,
    };
  };

  it('takes the actor, session and request ID from the request context', async () => {
    const { db, rows } = writer();
    await runWithContext(
      {
        requestId: 'req-1',
        ipAddress: '10.0.0.1',
        actor: { id: 3, displayName: 'Rami', role: 'ADMIN', sessionId: 's-1' },
      },
      () =>
        recordAudit(db, {
          action: 'account.role_changed',
          entityType: 'User',
          entityId: 9,
          entityLabel: 'Sara',
          before: { role: 'AGENT' },
          after: { role: 'MANAGER' },
        }),
    );
    expect(rows[0]).toMatchObject({
      scope: 'BUSINESS',
      actorId: 3,
      actorName: 'Rami',
      actorRole: 'ADMIN',
      sessionId: 's-1',
      requestId: 'req-1',
      entityId: '9',
      changes: { role: { from: 'AGENT', to: 'MANAGER' } },
    });
  });

  it('writes nothing for an update that changed nothing', async () => {
    const { db, rows } = writer();
    await recordAudit(db, {
      action: 'account.updated',
      entityType: 'User',
      before: { displayName: 'Sara' },
      after: { displayName: 'Sara' },
    });
    expect(rows).toEqual([]);
  });

  it('files sign-ins and password events under SECURITY and drops secret details', async () => {
    const { db, rows } = writer();
    await recordAudit(db, {
      action: 'auth.sign_in_failed',
      entityType: 'User',
      actor: null,
      details: { reason: 'wrong password', password: 'guess', token: 'x' },
    });
    expect(rows[0]).toMatchObject({
      scope: 'SECURITY',
      actorId: null,
      details: { reason: 'wrong password' },
    });
  });
});

describe('worker status', () => {
  const every = 60_000;
  const now = Date.now();
  const options = { disabled: false, runningHere: false, uptimeMs: 3_600_000 };
  const run = (overrides: object) => ({
    lastStartedAt: new Date(now - 1000),
    lastSuccessAt: new Date(now - 500),
    lastFailureAt: null,
    consecutiveFailures: 0,
    ...overrides,
  });

  it('reports OK, failing, late, waiting, disabled and stuck workers', () => {
    expect(workerStatus(run({}), every, options, now)).toBe('OK');
    expect(
      workerStatus(
        run({ lastFailureAt: new Date(now - 100), consecutiveFailures: 2 }),
        every,
        options,
        now,
      ),
    ).toBe('FAILING');
    expect(
      workerStatus(
        run({
          lastStartedAt: new Date(now - 600_000),
          lastSuccessAt: new Date(now - 599_000),
        }),
        every,
        options,
        now,
      ),
    ).toBe('LATE');
    expect(
      workerStatus(
        run({
          lastStartedAt: new Date(now - 6 * 3_600_000),
          lastSuccessAt: new Date(now - 6 * 3_600_000 + 1000),
        }),
        600_000,
        { ...options, uptimeMs: 5000 },
        now,
      ),
    ).toBe('LATE');
    const ranAgo = (ms: number, everyMs: number) =>
      workerStatus(
        run({
          lastStartedAt: new Date(now - ms - 1000),
          lastSuccessAt: new Date(now - ms),
        }),
        everyMs,
        options,
        now,
      );
    expect(ranAgo(1_200_000, 600_000)).toBe('OK');
    expect(ranAgo(1_200_001, 600_000)).toBe('LATE');
    expect(ranAgo(60_000, 1000)).toBe('OK');
    expect(ranAgo(60_001, 1000)).toBe('LATE');
    expect(
      workerStatus(undefined, every, { ...options, uptimeMs: 1000 }, now),
    ).toBe('WAITING');
    expect(
      workerStatus(undefined, every, { ...options, disabled: true }, now),
    ).toBe('DISABLED');
    expect(
      workerStatus(
        run({
          lastStartedAt: new Date(now - STUCK_RUN_MS - 1),
          lastSuccessAt: new Date(now - STUCK_RUN_MS - 2),
        }),
        every,
        options,
        now,
      ),
    ).toBe('STUCK');
  });
});
