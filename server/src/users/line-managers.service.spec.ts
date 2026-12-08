import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { LineManagerType, UserRole } from '../../generated/prisma/client';
import { LineManagersService } from './line-managers.service';
import { recordAudit } from '../audit/audit';
import { notify } from '../notifications/notification-events';

jest.mock('../audit/audit', () => ({ recordAudit: jest.fn() }));
jest.mock('../notifications/notification-events', () => ({
  notify: jest.fn(),
}));

type FakeUser = {
  id: number;
  displayName: string;
  role: UserRole;
  status: 'ACTIVE' | 'INACTIVE';
};
type Link = {
  id: number;
  userId: number;
  managerId: number;
  type: LineManagerType;
};

/**
 * An in-memory stand-in for the handful of Prisma calls the service makes.
 * The one-primary index and the self-link check are asserted on every write,
 * the way PostgreSQL would.
 */
function fakeDatabase(users: FakeUser[], links: Link[] = []) {
  let nextId = links.length + 1;
  const person = (id: number) => {
    const u = users.find((x) => x.id === id)!;
    return { ...u, email: `${id}@example.test`, jobTitle: null };
  };
  const checkConstraints = () => {
    for (const l of links)
      if (l.userId === l.managerId) throw new Error('self');
    const primaries = links
      .filter((l) => l.type === 'PRIMARY')
      .map((l) => l.userId);
    if (new Set(primaries).size !== primaries.length)
      throw new Error('two primaries');
  };
  const db = {
    $executeRaw: jest.fn(() => Promise.resolve(0)),
    $queryRaw: jest.fn(
      (strings: TemplateStringsArray, ...values: unknown[]) => {
        if (!strings.join('?').includes('WITH RECURSIVE'))
          return Promise.resolve([]);
        const [managerId, , userId] = values as number[];
        const path = [managerId];
        let at = managerId;
        while (at !== userId) {
          const up = links.find((l) => l.userId === at && l.type === 'PRIMARY');
          if (!up || path.includes(up.managerId)) return Promise.resolve([]);
          path.push(up.managerId);
          at = up.managerId;
        }
        return Promise.resolve([{ path }]);
      },
    ),
    user: {
      findUnique: jest.fn(({ where }: { where: { id: number } }) => {
        const u = users.find((x) => x.id === where.id);
        return Promise.resolve(
          u ? { ...u, activatedAt: new Date(), sessionVersion: 0 } : null,
        );
      }),
      findMany: jest.fn(({ where }: { where: { id: { in: number[] } } }) =>
        Promise.resolve(
          users
            .filter((u) => where.id.in.includes(u.id))
            .map((u) => ({
              id: u.id,
              status: u.status,
              displayName: u.displayName,
            })),
        ),
      ),
    },
    userSession: { findFirst: jest.fn(() => Promise.resolve({ id: 's' })) },
    userLineManager: {
      findMany: jest.fn(({ where }: { where: { userId: number } }) =>
        Promise.resolve(
          links
            .filter((l) => l.userId === where.userId)
            .map((l) => ({ ...l, manager: person(l.managerId) })),
        ),
      ),
      deleteMany: jest.fn(({ where }: { where: { id: { in: number[] } } }) => {
        for (const id of where.id.in)
          links.splice(
            links.findIndex((l) => l.id === id),
            1,
          );
        return Promise.resolve({ count: where.id.in.length });
      }),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: number };
          data: { type: LineManagerType };
        }) => {
          links.find((l) => l.id === where.id)!.type = data.type;
          checkConstraints();
          return Promise.resolve({});
        },
      ),
      createMany: jest.fn(({ data }: { data: Omit<Link, 'id'>[] }) => {
        for (const row of data) links.push({ ...row, id: nextId++ });
        checkConstraints();
        return Promise.resolve({ count: data.length });
      }),
    },
  };
  const prisma = {
    $transaction: (fn: (d: typeof db) => unknown) => fn(db),
  };
  return { prisma, db, links };
}

const people: FakeUser[] = [
  { id: 1, displayName: 'Admin', role: 'ADMIN', status: 'ACTIVE' },
  { id: 2, displayName: 'Sara', role: 'EMPLOYEE', status: 'ACTIVE' },
  { id: 3, displayName: 'Omar', role: 'MANAGER', status: 'ACTIVE' },
  { id: 4, displayName: 'Lina', role: 'AGENT', status: 'ACTIVE' },
  { id: 5, displayName: 'Gone', role: 'EMPLOYEE', status: 'INACTIVE' },
  { id: 6, displayName: 'Other admin', role: 'ADMIN', status: 'ACTIVE' },
  { id: 7, displayName: 'Owner', role: 'SUPER_ADMIN', status: 'ACTIVE' },
];
const admin = { id: 1, role: 'ADMIN' as UserRole, sessionVersion: 0, sid: 's' };
const owner = {
  id: 7,
  role: 'SUPER_ADMIN' as UserRole,
  sessionVersion: 0,
  sid: 's',
};

function service(links: Link[] = []) {
  const fake = fakeDatabase(people, links);
  return {
    ...fake,
    service: new LineManagersService(fake.prisma as never),
  };
}

describe('LineManagersService.replace', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sets a primary and additional line managers, audits and notifies', async () => {
    const { service: s, links } = service();
    const view = await s.replace(admin, 2, { primaryId: 3, secondaryIds: [4] });
    expect(view.primary?.id).toBe(3);
    expect(view.secondary.map((p) => p.id)).toEqual([4]);
    expect(links).toHaveLength(2);
    expect(recordAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'account.line_managers_changed',
        entityId: 2,
        before: { primaryLineManager: null, additionalLineManagers: [] },
        after: { primaryLineManager: 'Omar', additionalLineManagers: ['Lina'] },
      }),
    );
    expect(notify).toHaveBeenCalledWith(expect.anything(), [2], {
      type: 'LINE_MANAGERS_CHANGED',
      actorUserId: 1,
    });
  });

  it('changes nothing, audits nothing and notifies nobody when the set is the same', async () => {
    const { service: s } = service([
      { id: 1, userId: 2, managerId: 3, type: 'PRIMARY' },
    ]);
    await s.replace(admin, 2, { primaryId: 3, secondaryIds: [] });
    expect(recordAudit).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('swaps primary and secondary without ever holding two primaries', async () => {
    const { service: s, links } = service([
      { id: 1, userId: 2, managerId: 3, type: 'PRIMARY' },
      { id: 2, userId: 2, managerId: 4, type: 'SECONDARY' },
    ]);
    const view = await s.replace(admin, 2, { primaryId: 4, secondaryIds: [3] });
    expect(view.primary?.id).toBe(4);
    expect(links.find((l) => l.managerId === 3)?.type).toBe('SECONDARY');
  });

  it('clears all line managers: no managers is a valid state', async () => {
    const { service: s, links } = service([
      { id: 1, userId: 2, managerId: 3, type: 'PRIMARY' },
    ]);
    const view = await s.replace(admin, 2, {
      primaryId: null,
      secondaryIds: [],
    });
    expect(view).toEqual({ primary: null, secondary: [] });
    expect(links).toHaveLength(0);
  });

  it.each([
    ['self as primary', { primaryId: 2, secondaryIds: [] }],
    ['self as additional', { primaryId: null, secondaryIds: [2] }],
    ['same person twice', { primaryId: 3, secondaryIds: [3] }],
    [
      'more than five additional',
      { primaryId: null, secondaryIds: [3, 4, 6, 7, 8, 9] },
    ],
  ])('refuses %s', async (_, dto) => {
    const { service: s } = service();
    await expect(s.replace(admin, 2, dto)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('refuses a deactivated person as a new line manager', async () => {
    const { service: s } = service();
    await expect(
      s.replace(admin, 2, { primaryId: 5, secondaryIds: [] }),
    ).rejects.toThrow('Line managers must be active accounts.');
  });

  it('keeps an existing link to a since-deactivated line manager when other links change', async () => {
    const { service: s } = service([
      { id: 1, userId: 2, managerId: 5, type: 'PRIMARY' },
    ]);
    const view = await s.replace(admin, 2, { primaryId: 5, secondaryIds: [4] });
    expect(view.primary?.id).toBe(5);
  });

  it('refuses a primary loop and names the chain', async () => {
    // Sara → Omar → Lina; making Sara Lina's primary closes the loop.
    const { service: s } = service([
      { id: 1, userId: 2, managerId: 3, type: 'PRIMARY' },
      { id: 2, userId: 3, managerId: 4, type: 'PRIMARY' },
    ]);
    const attempt = s.replace(admin, 4, { primaryId: 2, secondaryIds: [] });
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(
      s.replace(admin, 4, { primaryId: 2, secondaryIds: [] }),
    ).rejects.toThrow('This would create a loop: Lina → Sara → Omar → Lina.');
  });

  it('allows the matrix case: a secondary link back up the chain is not a loop', async () => {
    // Omar is Sara's primary; Sara becomes Omar's additional line manager.
    const { service: s } = service([
      { id: 1, userId: 2, managerId: 3, type: 'PRIMARY' },
    ]);
    const view = await s.replace(admin, 3, {
      primaryId: null,
      secondaryIds: [2],
    });
    expect(view.secondary.map((p) => p.id)).toEqual([2]);
  });

  it.each([6, 7])(
    'an admin cannot change line managers of admin account %i',
    async (target) => {
      const { service: s } = service();
      await expect(
        s.replace(admin, target, { primaryId: 3, secondaryIds: [] }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  it('the super admin can change line managers of an admin', async () => {
    const { service: s } = service();
    const view = await s.replace(owner, 6, { primaryId: 7, secondaryIds: [] });
    expect(view.primary?.id).toBe(7);
  });

  it('an admin may pick an admin as someone else’s line manager', async () => {
    const { service: s } = service();
    const view = await s.replace(admin, 2, { primaryId: 6, secondaryIds: [] });
    expect(view.primary?.id).toBe(6);
  });

  it('serializes every write behind the reporting-line lock', async () => {
    const { service: s, db } = service();
    await s.replace(admin, 2, { primaryId: 3, secondaryIds: [] });
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    expect(
      (
        db.$executeRaw.mock.calls[0] as unknown as [TemplateStringsArray]
      )[0].join(''),
    ).toContain('pg_advisory_xact_lock');
  });
});
