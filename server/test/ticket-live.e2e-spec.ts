import { MailProvider } from '../src/auth/mail.provider';
import { FakeMailProvider } from './fake-mail.provider';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { removeFixtures } from './fixture-cleanup';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from './http-test';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { User, UserRole } from '../generated/prisma/client';

type Presence = {
  ticketId: number;
  viewers: {
    id: number;
    displayName: string;
    typing: boolean;
    working: boolean;
    editing?: string;
  }[];
};

const waitFor = async (check: () => boolean | Promise<boolean>) => {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for condition');
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

describe('Live ticket screens (sockets, PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let url: string;
  let users: Record<string, User>;
  let ticketId: number, teamId: number, cycleId: number;
  const sessionIds: Record<string, string> = {};
  const sockets: Socket[] = [];
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (name: string) =>
    jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    });
  const patch = (path: string, who: string, body: object) =>
    request(app.getHttpServer())
      .patch(path)
      .set('Authorization', `Bearer ${token(who)}`)
      .send(body);
  const post = (path: string, who: string, body: object) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token(who)}`)
      .send(body);

  /** Connects as `who` and records every live event it receives. */
  const connect = async (who: string) => {
    const socket = io(`${url}/tickets`, {
      auth: { token: token(who) },
      transports: ['websocket'],
      forceNew: true,
    });
    sockets.push(socket);
    const events = { changed: [] as number[], presence: [] as Presence[] };
    socket.on('ticket:changed', (payload: { ticketId: number }) =>
      events.changed.push(payload.ticketId),
    );
    socket.on('ticket:presence', (payload: Presence) =>
      events.presence.push(payload),
    );
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    const join = (id = ticketId) =>
      socket.emitWithAck('ticket:join', { ticketId: id }) as Promise<{
        ok: boolean;
        presence?: boolean;
      }>;
    return { socket, events, join };
  };
  const lastPresence = (events: { presence: Presence[] }) =>
    events.presence[events.presence.length - 1]?.viewers ?? [];

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app as NestExpressApplication);
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${address.port}`;
    db = app.get(PrismaService);
    await waitFor(
      async () =>
        (
          await db.$queryRaw<{ count: bigint }[]>`
            SELECT count(*) AS count FROM pg_stat_activity
            WHERE datname = current_database()
              AND query = 'LISTEN ticket_presence'`
        )[0].count > 0n,
    );
  });
  afterAll(async () => {
    await app?.close();
  });
  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.disconnect();
    await removeFixtures(db, {
      users: Object.values(users ?? {}).map((user) => user.id),
      teams: [teamId],
    });
  });
  beforeEach(async () => {
    users = {};
    const prefix = randomUUID();
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      manager: 'MANAGER',
      agent: 'AGENT',
      second: 'AGENT',
      outsider: 'AGENT',
      watcher: 'EMPLOYEE',
      stranger: 'EMPLOYEE',
      admin: 'ADMIN',
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${name}-${prefix}`.slice(0, 50),
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role: role as UserRole,
          status: 'ACTIVE',
        },
      });
    }
    teamId = (
      await db.team.create({
        data: { name: `live-${prefix}`, scope: 'GLOBAL' },
      })
    ).id;
    await db.teamMember.createMany({
      data: ['agent', 'second'].map((name) => ({
        teamId,
        userId: users[name].id,
      })),
    });
    const categoryId = (
      await db.ticketCategory.create({ data: { name: prefix } })
    ).id;
    ticketId = (
      await db.ticket.create({
        data: {
          title: 'Live ticket',
          description: 'Live description',
          requesterId: users.employee.id,
          categoryId,
          status: 'IN_PROGRESS',
          assignedTeamId: teamId,
          assignedAgentId: users.agent.id,
          allRegions: true,
          allDepartments: true,
          workCycles: {
            create: {
              sequenceNumber: 1,
              type: 'ORIGINAL',
              startedAt: new Date(),
            },
          },
          watchers: { create: { userId: users.watcher.id } },
        },
      })
    ).id;
    cycleId = (
      await db.ticketWorkCycle.findFirstOrThrow({ where: { ticketId } })
    ).id;
  });

  it('lets only people who can read the ticket join, and presence only for staff on it', async () => {
    expect(await (await connect('employee')).join()).toEqual({
      ok: true,
      presence: false,
    });
    expect(await (await connect('watcher')).join()).toEqual({
      ok: true,
      presence: false,
    });
    expect(await (await connect('agent')).join()).toEqual({
      ok: true,
      presence: true,
    });
    expect(await (await connect('manager')).join()).toEqual({
      ok: true,
      presence: true,
    });
    expect(await (await connect('outsider')).join()).toEqual({
      ok: true,
      presence: true,
    });
    expect(await (await connect('admin')).join()).toEqual({
      ok: true,
      presence: true,
    });
    expect(await (await connect('stranger')).join()).toEqual({ ok: false });
    expect(await (await connect('agent')).join(ticketId + 100000)).toEqual({
      ok: false,
    });
  });

  it('rejects sockets without a valid session', async () => {
    const socket = io(`${url}/tickets`, {
      auth: { token: 'nope' },
      transports: ['websocket'],
      forceNew: true,
    });
    sockets.push(socket);
    await expect(
      new Promise((resolve, reject) => {
        socket.once('connect', () => resolve(undefined));
        socket.once('connect_error', reject);
      }),
    ).rejects.toThrow('Unauthorized');
  });

  it('tells every viewer after a committed change, without content', async () => {
    const employee = await connect('employee');
    const agent = await connect('agent');
    const watcher = await connect('watcher');
    await employee.join();
    await agent.join();
    await watcher.join();
    await post(`/tickets/${ticketId}/messages`, 'employee', {
      content: 'Still broken',
      expectedCycleId: cycleId,
      clientRequestId: randomUUID(),
    }).expect(201);
    await waitFor(
      () =>
        agent.events.changed.includes(ticketId) &&
        employee.events.changed.includes(ticketId) &&
        watcher.events.changed.includes(ticketId),
    );
  });

  it('shows staff who is viewing and typing; employees never get presence', async () => {
    const employee = await connect('employee');
    const agent = await connect('agent');
    const manager = await connect('manager');
    await employee.join();
    await agent.join();
    await manager.join();
    await waitFor(() =>
      lastPresence(manager.events).some(
        (viewer) => viewer.id === users.agent.id,
      ),
    );
    agent.socket.emit('ticket:typing', { ticketId, typing: true });
    await waitFor(() =>
      lastPresence(manager.events).some(
        (viewer) => viewer.id === users.agent.id && viewer.typing,
      ),
    );
    // Typing from someone not working the ticket is ignored.
    employee.socket.emit('ticket:typing', { ticketId, typing: true });
    agent.socket.emit('ticket:typing', { ticketId, typing: false });
    await waitFor(() =>
      lastPresence(manager.events).some(
        (viewer) => viewer.id === users.agent.id && !viewer.typing,
      ),
    );
    agent.socket.disconnect();
    await waitFor(
      () => !lastPresence(manager.events).some((v) => v.id === users.agent.id),
    );
    expect(employee.events.presence).toEqual([]);
    expect(
      manager.events.presence.flatMap((p) => p.viewers.map((v) => v.id)),
    ).not.toContain(users.employee.id);
  });

  it('shows agents of any team as working and administrators as viewing, and ignores their typing', async () => {
    const reader = await connect('outsider');
    const admin = await connect('admin');
    const manager = await connect('manager');
    await reader.join();
    await admin.join();
    await manager.join();
    const viewer = (id: number) =>
      lastPresence(manager.events).find((v) => v.id === id);
    await waitFor(
      () =>
        viewer(users.outsider.id)?.working === true &&
        viewer(users.admin.id)?.working === false &&
        viewer(users.manager.id)?.working === true,
    );
    admin.socket.emit('ticket:typing', { ticketId, typing: true });
    await settle();
    expect(
      manager.events.presence.some((p) =>
        p.viewers.some((v) => v.id === users.admin.id && v.typing),
      ),
    ).toBe(false);
  });

  it('keeps a reassigned agent working on the ticket, still told about changes', async () => {
    const agent = await connect('agent');
    const manager = await connect('manager');
    await agent.join();
    await manager.join();
    await waitFor(
      () =>
        lastPresence(manager.events).find((v) => v.id === users.agent.id)
          ?.working === true,
    );
    await patch(`/tickets/${ticketId}/assignment`, 'manager', {
      teamId,
      agentId: users.second.id,
    }).expect(200);
    await waitFor(() => agent.events.changed.includes(ticketId));
    await settle();
    expect(
      lastPresence(manager.events).find((v) => v.id === users.agent.id)
        ?.working,
    ).toBe(true);
    agent.events.changed.length = 0;
    await db.ticket.update({
      where: { id: ticketId },
      data: { title: 'Changed after reassignment' },
    });
    await waitFor(() => agent.events.changed.includes(ticketId));
  });

  it('drops a viewer who loses access after one last signal', async () => {
    const watcher = await connect('watcher');
    const manager = await connect('manager');
    await watcher.join();
    await manager.join();
    await db.ticketWatcher.deleteMany({
      where: { ticketId, userId: users.watcher.id },
    });
    await db.ticket.update({
      where: { id: ticketId },
      data: { title: 'Changed after unwatching' },
    });
    await waitFor(() => watcher.events.changed.includes(ticketId));
    watcher.events.changed.length = 0;
    const seen = manager.events.changed.length;
    await settle();
    await db.ticket.update({
      where: { id: ticketId },
      data: { title: 'Changed again' },
    });
    await waitFor(() => manager.events.changed.length > seen);
    await settle();
    expect(watcher.events.changed).toEqual([]);
  });

  it('shows staff which field a colleague is editing, and never shows employees', async () => {
    const agent = await connect('agent');
    const manager = await connect('manager');
    const employee = await connect('employee');
    for (const { join } of [agent, manager, employee])
      expect((await join()).ok).toBe(true);
    const editing = () =>
      lastPresence(manager.events).find(({ id }) => id === users.agent.id)
        ?.editing;
    agent.socket.emit('ticket:editing', { ticketId, field: 'description' });
    await waitFor(() => editing() === 'description');
    employee.socket.emit('ticket:editing', { ticketId, field: 'title' });
    agent.socket.emit('ticket:editing', { ticketId, field: null });
    await waitFor(() => editing() === undefined);
    await settle();
    expect(employee.events.presence).toEqual([]);
    expect(
      manager.events.presence.flatMap(({ viewers }) =>
        viewers.map(({ id }) => id),
      ),
    ).not.toContain(users.employee.id);
  });

  it('refuses a status change made against an older version of the ticket', async () => {
    const before = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
    });
    await db.ticket.update({
      where: { id: ticketId },
      data: { title: 'Edited by a colleague' },
    });
    await patch(`/tickets/${ticketId}/status`, 'agent', {
      status: 'BLOCKED',
      expectedUpdatedAt: before.updatedAt.toISOString(),
    }).expect(409);
    const current = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
    });
    expect(current.status).toBe('IN_PROGRESS');
    await patch(`/tickets/${ticketId}/status`, 'agent', {
      status: 'BLOCKED',
      message: 'Waiting for a part from the supplier',
      expectedUpdatedAt: current.updatedAt.toISOString(),
    }).expect(200);
  });
});
