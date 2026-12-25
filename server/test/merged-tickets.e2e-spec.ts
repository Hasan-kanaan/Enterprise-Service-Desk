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
import {
  NotificationType,
  TicketStatus,
  User,
  UserRole,
} from '../generated/prisma/client';
import { AnalyticsService } from '../src/analytics/analytics.service';
import { AutoCloseService } from '../src/tickets/auto-close.service';
import { SlaEscalationService } from '../src/tickets/sla-escalation.service';
import { AttachmentStorage } from '../src/tickets/attachment-storage';
import {
  personZip,
  ticketsJsonl,
} from '../src/privacy/exports/data-export.builders';
import { anonymizeTicket, formerUserId } from '../src/privacy/anonymize';
import { MERGED_MESSAGE } from '../src/tickets/ticket-authorization.service';
import { AssistantToolsService } from '../src/ai/assistant/assistant-tools.service';

type Person = { id: number; displayName: string };
type Origin = { ticketId: number; requester: Person };
type Row = {
  id: number;
  ticketId: number;
  content: string | null;
  createdInCycleId: number;
  canEdit: boolean;
  origin?: Origin;
  sentTo?: Origin[];
};
type Conversation = {
  total: number;
  records: Row[];
  cycles: { id: number }[];
  hasMore: boolean;
  nextCursor: string | null;
};
type Detail = {
  status: TicketStatus;
  handledTogether: { status: TicketStatus; since: string } | null;
  mergedInto?: { id: number; title: string; status: string } | null;
  mergedTickets?: {
    id: number;
    title: string;
    status: string;
    requester: Person;
  }[];
  sla: { current: { state: string | null } };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 500));
const waitFor = async (check: () => boolean | Promise<boolean>) => {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for condition');
};

describe('Merged tickets (sockets, PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let url: string;
  let users: Record<string, User>;
  let mail: { id: number }, network: { id: number };
  let categoryId: number;
  let main: number, sara: number;
  const sessionIds: Record<string, string> = {};
  const sockets: Socket[] = [];
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (name: string) =>
    jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    });
  const send = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    who: string,
    body: object = {},
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token(who)}`)
      .send(body);
  const read = async <T>(path: string, who: string) =>
    (await send('get', path, who).expect(200)).body as T;
  const text = async (path: string, who: string) =>
    JSON.stringify(await read<unknown>(path, who));
  const detail = (id: number, who: string) =>
    read<Detail>(`/tickets/${id}`, who);
  const talk = (id: number, who: string, query = '') =>
    read<Conversation>(`/tickets/${id}/messages${query}`, who);
  const row = (id: number) =>
    db.ticket.findUniqueOrThrow({
      where: { id },
      include: { workCycles: { orderBy: { sequenceNumber: 'asc' } } },
    });
  const cycle = async (id: number) => (await row(id)).workCycles.at(-1)!.id;
  const say = async (id: number, who: string, content: string, more = {}) =>
    send('post', `/tickets/${id}/messages`, who, {
      content,
      expectedCycleId: await cycle(id),
      clientRequestId: randomUUID(),
      ...more,
    });
  const merge = (id: number, into: number, who = 'agent', more = {}) =>
    send('post', `/tickets/${id}/merge`, who, { intoTicketId: into, ...more });
  const undo = (id: number, who = 'agent') =>
    send('delete', `/tickets/${id}/merge`, who);
  const resolve = (id: number, who = 'agent') =>
    send('patch', `/tickets/${id}/status`, who, {
      status: 'RESOLVED',
      resolutionSummary: 'The mail relay was restarted',
    });
  const person = (name: string) => ({
    id: users[name].id,
    displayName: users[name].displayName,
  });
  const told = async (id: number, type: NotificationType) =>
    (
      await db.notification.findMany({
        where: { ticketId: id, type },
        select: { recipientUserId: true },
      })
    )
      .map(({ recipientUserId }) =>
        Object.keys(users).find((name) => users[name].id === recipientUserId)!,
      )
      .sort();
  const listed = async (who: string, query: string) =>
    (
      await read<{ items: { id: number }[] }>(
        `/tickets?categoryId=${categoryId}&${query}`,
        who,
      )
    ).items
      .map(({ id }) => id)
      .sort((a, b) => a - b);
  const ticket = async (
    requester: string,
    data: {
      status?: TicketStatus;
      team?: number | null;
      agent?: string | null;
      watcher?: string;
    } = {},
  ) =>
    (
      await db.ticket.create({
        data: {
          title: `Secret of ${requester} ${randomUUID().slice(0, 6)}`,
          description: `Only ${requester} knows`,
          requesterId: users[requester].id,
          categoryId,
          status: data.status ?? 'IN_PROGRESS',
          waitingSince:
            data.status === 'WAITING_FOR_EMPLOYEE' ? new Date() : null,
          assignedTeamId: data.team === undefined ? mail.id : data.team,
          assignedAgentId:
            data.agent === null ? null : users[data.agent ?? 'agent'].id,
          allRegions: true,
          allDepartments: true,
          ...(data.watcher
            ? { watchers: { create: { userId: users[data.watcher].id } } }
            : {}),
          workCycles: {
            create: {
              sequenceNumber: 1,
              type: 'ORIGINAL',
              startedAt: new Date(),
            },
          },
        },
      })
    ).id;
  const connect = async (who: string, id: number) => {
    const socket = io(`${url}/tickets`, {
      auth: { token: token(who) },
      transports: ['websocket'],
      forceNew: true,
    });
    sockets.push(socket);
    const changed: number[] = [];
    socket.on('ticket:changed', (payload: { ticketId: number }) =>
      changed.push(payload.ticketId),
    );
    await new Promise<void>((done, fail) => {
      socket.once('connect', () => done());
      socket.once('connect_error', fail);
    });
    await socket.emitWithAck('ticket:join', { ticketId: id });
    return changed;
  };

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
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    db = app.get(PrismaService);
  });
  afterAll(async () => {
    await app?.close();
  });
  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.disconnect();
    await db.attachment.deleteMany({
      where: {
        uploaderId: { in: Object.values(users ?? {}).map((user) => user.id) },
      },
    });
    await removeFixtures(db, {
      users: Object.values(users ?? {}).map((user) => user.id),
      teams: [mail.id, network.id],
      categories: [categoryId],
      tickets: [main, sara],
    });
  });
  beforeEach(async () => {
    users = {};
    const prefix = randomUUID().slice(0, 8);
    for (const [name, role] of Object.entries({
      ali: 'EMPLOYEE',
      sara: 'EMPLOYEE',
      omar: 'EMPLOYEE',
      follower: 'EMPLOYEE',
      manager: 'MANAGER',
      networkManager: 'MANAGER',
      agent: 'AGENT',
      networkAgent: 'AGENT',
      admin: 'ADMIN',
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${name} ${prefix}`,
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role: role as UserRole,
        },
      });
    }
    const team = (name: string, manager: string, member: string) =>
      db.team.create({
        data: {
          name: `${name} ${prefix}`,
          scope: 'GLOBAL',
          managers: { create: { managerId: users[manager].id } },
          members: { create: { userId: users[member].id } },
        },
      });
    mail = await team('Mail', 'manager', 'agent');
    network = await team('Network', 'networkManager', 'networkAgent');
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Mail ${prefix}` } })
    ).id;
    main = await ticket('ali');
    sara = await ticket('sara', {
      team: network.id,
      agent: 'networkAgent',
      watcher: 'follower',
    });
  });

  it('keeps a merged ticket open and shows each side only what it may see', async () => {
    expect((await merge(sara, main).expect(201)).body).toMatchObject({
      id: sara,
      status: 'IN_PROGRESS',
    });
    expect(await row(sara)).toMatchObject({
      status: 'IN_PROGRESS',
      mergedIntoId: main,
      mergedById: users.agent.id,
      assignedTeamId: network.id,
      assignedAgentId: users.networkAgent.id,
    });
    const titles = {
      main: (await row(main)).title,
      sara: (await row(sara)).title,
    };
    for (const who of ['sara', 'follower']) {
      const seen = await detail(sara, who);
      expect(seen.handledTogether).toEqual({
        status: 'IN_PROGRESS',
        since: expect.any(String) as unknown,
      });
      expect(seen).not.toHaveProperty('mergedInto');
      expect(seen).not.toHaveProperty('mergedTickets');
      for (const path of ['', '/history', '/messages', '/links', '/changes']) {
        const body = await text(`/tickets/${sara}${path}`, who);
        for (const secret of [titles.main, users.ali.displayName, 'Only ali'])
          expect(body).not.toContain(secret);
        expect(body).not.toContain('mergedInto');
      }
      await send('get', `/tickets/${main}`, who).expect(404);
      await send('get', `/tickets/${main}/messages`, who).expect(404);
      await send('get', `/tickets/${sara}/events`, who).expect(403);
    }
    expect(await text('/tickets', 'sara')).not.toContain(titles.main);
    const alis = await detail(main, 'ali');
    expect(alis.handledTogether).toBeNull();
    expect(alis).not.toHaveProperty('mergedTickets');
    for (const path of ['', '/history', '/messages', '/links', '/changes']) {
      const body = await text(`/tickets/${main}${path}`, 'ali');
      for (const secret of [titles.sara, users.sara.displayName, 'Only sara'])
        expect(body).not.toContain(secret);
    }
    await send('get', `/tickets/${sara}`, 'ali').expect(404);
    for (const who of ['agent', 'networkManager', 'admin']) {
      expect((await detail(sara, who)).mergedInto).toMatchObject({
        id: main,
        title: titles.main,
        status: 'IN_PROGRESS',
      });
      expect((await detail(main, who)).mergedTickets).toEqual([
        {
          id: sara,
          title: titles.sara,
          status: 'IN_PROGRESS',
          requester: person('sara'),
        },
      ]);
    }
    expect(await told(sara, 'TICKET_MERGED')).toEqual([
      'follower',
      'networkAgent',
      'sara',
    ]);
    expect(await told(main, 'TICKET_MERGED')).toEqual([]);
    const events = await read<{ items: object[] }>(
      `/tickets/${sara}/events`,
      'agent',
    );
    expect(events.items[0]).toMatchObject({
      changedBy: person('agent'),
      status: null,
      mergedInto: { from: null, to: { id: main, title: titles.main } },
    });
    const tool = await app
      .get(AssistantToolsService)
      .run(
        { id: users.sara.id, role: 'EMPLOYEE' },
        'get_my_ticket',
        { ticketId: sara },
        false,
      );
    expect(tool.response).toMatchObject({ ticket: { id: sara } });
    expect(JSON.stringify(tool)).not.toContain(titles.main);
  });

  it('refuses merges that make no sense and merges only by support', async () => {
    const closed = await ticket('omar', { status: 'CLOSED' });
    const pending = await ticket('agent', {
      status: 'PENDING_APPROVAL',
      agent: null,
      team: null,
    });
    const third = await ticket('omar');
    const says = async (
      call: ReturnType<typeof merge>,
      status: number,
      message: string,
    ) => expect((await call.expect(status)).body).toMatchObject({ message });
    await says(merge(main, main), 400, "A ticket can't be merged into itself.");
    await merge(sara, main, 'sara').expect(403);
    await merge(sara, main, 'ali').expect(404);
    await merge(sara, main, 'admin').expect(403);
    await says(
      merge(closed, main),
      409,
      'Only a ticket that is still open can be merged.',
    );
    await says(
      merge(sara, closed),
      409,
      `Ticket #${closed} isn't open. Choose the ticket being worked on.`,
    );
    await says(
      merge(pending, main),
      409,
      "This request is waiting for approval, so it can't be merged yet.",
    );
    await merge(pending, main, 'networkAgent').expect(404);
    await merge(sara, pending, 'networkAgent').expect(404);
    await merge(sara, main).expect(201);
    await says(
      merge(sara, third),
      409,
      `This ticket is already merged into #${main}.`,
    );
    const chain = `Ticket #${sara} is itself merged into #${main}. Choose #${main} instead.`;
    await says(merge(third, sara), 409, chain);
    await says(merge(main, sara), 409, chain);
    await undo(sara, 'sara').expect(403);
    await undo(sara, 'ali').expect(404);
    await undo(third).expect(409);
  });

  it('cancels open subtasks of a merged ticket only when that is confirmed', async () => {
    const subtask = await db.subtask.create({
      data: {
        ticketId: sara,
        createdInCycleId: await cycle(sara),
        title: 'Check the relay',
        description: '',
        assignedTeamId: mail.id,
      },
    });
    expect((await merge(sara, main).expect(409)).body).toMatchObject({
      code: 'OPEN_SUBTASKS',
      subtasks: [{ id: subtask.id, title: 'Check the relay' }],
    });
    await merge(sara, main, 'agent', { openSubtasksConfirmed: true }).expect(
      201,
    );
    expect(
      (await db.subtask.findUniqueOrThrow({ where: { id: subtask.id } }))
        .status,
    ).toBe('CANCELLED');
    const events = await read<{ items: object[] }>(
      `/tickets/${sara}/events`,
      'agent',
    );
    expect(events.items[1]).toMatchObject({
      changedBy: person('agent'),
      reason: `The ticket was merged into ticket #${main}.`,
      status: { from: 'TODO', to: 'CANCELLED' },
    });
  });

  it('leaves the work lists, the deadlines and the changes to the main ticket', async () => {
    const past = new Date('2026-01-02');
    await db.ticket.update({
      where: { id: sara },
      data: { firstResponseDueAt: past, resolutionDueAt: past },
    });
    const waiting = await ticket('omar', {
      status: 'WAITING_FOR_EMPLOYEE',
      team: null,
      agent: null,
    });
    const fresh = await ticket('omar', {
      status: 'NEW',
      team: null,
      agent: null,
    });
    for (const id of [sara, waiting, fresh]) await merge(id, main).expect(201);
    expect((await row(waiting)).status).toBe('IN_PROGRESS');
    expect(await listed('networkAgent', 'queue=team')).toEqual([]);
    expect(await listed('networkAgent', 'queue=assigned')).toEqual([]);
    expect(await listed('agent', 'queue=unassigned')).toEqual([]);
    expect(await listed('agent', '')).toEqual([main]);
    expect(await listed('agent', 'queue=all&sla=overdue')).toEqual([]);
    expect(await listed('agent', 'queue=all')).toEqual(
      [main, sara, waiting, fresh].sort((a, b) => a - b),
    );
    expect(await read('/ticket-workspace/home', 'networkAgent')).toMatchObject({
      open: 0,
      overdue: { count: 0 },
    });
    expect(await read('/tickets/summary', 'networkAgent')).toMatchObject({
      counts: [0, 0, 0],
    });
    expect((await detail(sara, 'sara')).sla.current.state).toBe('PAUSED');
    await app.get(SlaEscalationService).runSweep(new Date());
    expect(await told(sara, 'SLA_BREACHED')).toEqual([]);
    const workspace = await read<{ permissions: object }>(
      `/ticket-workspace/tickets/${sara}`,
      'networkManager',
    );
    expect(workspace.permissions).toEqual({
      edit: false,
      take: false,
      assign: false,
      createSubtask: false,
      unmerge: true,
      close: false,
      reopen: false,
      decline: false,
      setPriority: false,
      statuses: [],
    });
    for (const [method, path, body] of [
      ['patch', '', { title: 'Another title' }],
      ['patch', '', { priority: 'LOW' }],
      ['patch', '/status', { status: 'BLOCKED', message: 'Waiting' }],
      ['patch', '/assignment', { agentId: null }],
      ['post', '/take', {}],
      ['post', '/subtasks', { title: 'Work', description: '' }],
      [
        'post',
        '/decline',
        { category: 'OUT_OF_SCOPE', reason: 'Not something for us' },
      ],
    ] as const)
      expect(
        (
          await send(
            method,
            `/tickets/${sara}${path}`,
            'networkManager',
            body,
          ).expect(409)
        ).body,
      ).toMatchObject({ message: MERGED_MESSAGE });
    const bulk = await send('post', '/tickets/bulk', 'networkManager', {
      action: 'priority',
      priority: 'LOW',
      tickets: [{ id: sara }],
    });
    expect(bulk.body).toMatchObject({
      failed: 1,
      results: [{ message: MERGED_MESSAGE }],
    });
  });

  it('puts a ticket back with its team when it is not a duplicate', async () => {
    const orphan = await ticket('omar', { team: network.id });
    await merge(sara, main).expect(201);
    await merge(orphan, main).expect(201);
    await undo(sara).expect(200);
    await undo(orphan).expect(200);
    expect(await row(sara)).toMatchObject({
      status: 'IN_PROGRESS',
      mergedIntoId: null,
      mergedAt: null,
      assignedTeamId: network.id,
      assignedAgentId: users.networkAgent.id,
    });
    expect(await row(orphan)).toMatchObject({
      status: 'NEW',
      assignedTeamId: network.id,
      assignedAgentId: null,
    });
    expect((await detail(sara, 'sara')).handledTogether).toBeNull();
    expect((await detail(main, 'agent')).mergedTickets).toEqual([]);
    expect(await told(sara, 'TICKET_UNMERGED')).toEqual([
      'follower',
      'networkAgent',
      'sara',
    ]);
    expect(await told(orphan, 'TICKET_REACHED_TEAM')).toEqual([
      'networkManager',
    ]);
    const events = await read<{ items: object[] }>(
      `/tickets/${sara}/events`,
      'agent',
    );
    expect(events.items[0]).toMatchObject({
      changedBy: person('agent'),
      mergedInto: { from: { id: main }, to: null },
    });
    expect(await listed('networkAgent', 'queue=team')).toEqual([sara, orphan]);
  });

  it('brings what a merged requester writes into the main conversation, for support only', async () => {
    await say(sara, 'sara', 'Written before the merge');
    await merge(sara, main).expect(201);
    await db.notification.deleteMany({
      where: { ticketId: { in: [main, sara] } },
    });
    expect((await say(main, 'ali', 'Ali says hello')).status).toBe(201);
    expect((await say(sara, 'sara', 'Sara says hello')).status).toBe(201);
    expect((await say(main, 'agent', 'Answer for Ali')).status).toBe(201);
    expect(
      (await talk(main, 'ali')).records.map(({ content }) => content),
    ).toEqual(['Ali says hello', 'Answer for Ali']);
    expect(
      (await talk(sara, 'sara')).records.map(({ content }) => content),
    ).toEqual(['Written before the merge', 'Sara says hello']);
    expect(await told(main, 'REQUESTER_MESSAGE')).toEqual(['agent', 'agent']);
    expect(await told(sara, 'REQUESTER_MESSAGE')).toEqual([]);
    for (const who of ['agent', 'admin']) {
      const seen = await talk(main, who);
      expect(seen.total).toBe(3);
      expect(
        seen.records.map(({ content, origin }) => [content, origin]),
      ).toEqual([
        ['Ali says hello', undefined],
        ['Sara says hello', { ticketId: sara, requester: person('sara') }],
        ['Answer for Ali', undefined],
      ]);
      const cycles = seen.cycles.map(({ id }) => id);
      for (const record of seen.records)
        expect(cycles).toContain(record.createdInCycleId);
      const last = await talk(main, who, '?limit=2');
      const first = await talk(
        main,
        who,
        `?limit=2&cursor=${encodeURIComponent(last.nextCursor!)}`,
      );
      expect(
        [...first.records, ...last.records].map(({ content }) => content),
      ).toEqual(['Ali says hello', 'Sara says hello', 'Answer for Ali']);
    }
    for (const body of [
      await text(`/tickets/${main}/messages`, 'ali'),
      await text(`/tickets/${sara}/messages`, 'sara'),
    ])
      for (const key of ['origin', 'sentTo', 'copyOf'])
        expect(body).not.toContain(key);
    expect(await text('/notifications', 'ali')).not.toContain(
      users.sara.displayName,
    );
    await undo(sara).expect(200);
    expect(
      (await talk(main, 'agent')).records.map(({ content }) => content),
    ).toEqual(['Ali says hello', 'Answer for Ali']);
  });

  it('sends a reply to the chosen requesters without telling them who else got it', async () => {
    const omar = await ticket('omar');
    const other = await ticket('omar');
    await merge(sara, main).expect(201);
    await merge(omar, main).expect(201);
    await db.notification.deleteMany({
      where: { ticketId: { in: [main, sara, omar] } },
    });
    const key = randomUUID();
    const all = { sendTo: 'ALL', clientRequestId: key };
    const sent = await say(main, 'agent', 'We found it', all);
    expect(sent.status).toBe(201);
    const again = await say(main, 'agent', 'We found it', all);
    expect(again.body).toMatchObject({ id: (sent.body as Row).id });
    expect(
      (await say(main, 'agent', 'Only Sara', { sendTo: [sara] })).status,
    ).toBe(201);
    expect((await say(main, 'agent', 'Only Ali')).status).toBe(201);
    const contents = async (id: number, who: string) =>
      (await talk(id, who)).records.map(({ content }) => content);
    expect(await contents(main, 'ali')).toEqual(['We found it', 'Only Ali']);
    expect(await contents(sara, 'sara')).toEqual(['We found it', 'Only Sara']);
    expect(await contents(omar, 'omar')).toEqual(['We found it']);
    const seen = (await talk(main, 'agent')).records;
    expect(seen.map(({ content }) => content)).toEqual([
      'We found it',
      'Only Sara',
      'Only Ali',
    ]);
    expect(seen[0].sentTo?.map(({ ticketId }) => ticketId)).toEqual([
      main,
      sara,
      omar,
    ]);
    expect(seen[1].origin?.ticketId).toBe(sara);
    expect(await told(sara, 'SUPPORT_MESSAGE')).toEqual([
      'follower',
      'follower',
      'sara',
      'sara',
    ]);
    expect(await told(omar, 'SUPPORT_MESSAGE')).toEqual(['omar']);
    expect(await told(main, 'SUPPORT_MESSAGE')).toEqual(['ali', 'ali']);
    expect((await row(omar)).firstRespondedAt).not.toBeNull();
    for (const [id, who] of [
      [main, 'ali'],
      [sara, 'sara'],
      [omar, 'omar'],
    ] as const) {
      const body = await text(`/tickets/${id}/messages`, who);
      for (const hidden of ['origin', 'sentTo', 'copyOf'])
        expect(body).not.toContain(hidden);
      for (const name of ['ali', 'sara', 'omar'].filter((n) => n !== who))
        expect(body).not.toContain(users[name].displayName);
    }
    await send(
      'patch',
      `/tickets/${main}/messages/${(sent.body as Row).id}`,
      'agent',
      { content: 'We fixed it', expectedCycleId: await cycle(main) },
    ).expect(200);
    expect(await contents(sara, 'sara')).toEqual(['We fixed it', 'Only Sara']);
    await send(
      'delete',
      `/tickets/${main}/messages/${(sent.body as Row).id}`,
      'agent',
      { expectedCycleId: await cycle(main) },
    ).expect(200);
    expect(await contents(sara, 'sara')).toEqual([null, 'Only Sara']);
    const stranger = await say(main, 'agent', 'No', { sendTo: [other] });
    expect(stranger.status).toBe(400);
    expect(stranger.body).toMatchObject({
      message: 'Choose only tickets that are merged into this one.',
    });
    for (const sendTo of ['ALL', [sara]])
      expect((await say(main, 'ali', 'Hello all', { sendTo })).status).toBe(
        403,
      );
    for (const sendTo of ['EVERYONE', [], [sara, sara], ['x']])
      expect((await say(main, 'agent', 'No', { sendTo })).status).toBe(400);
  });

  it('keeps files of a merged ticket away from the other requester and refuses to send files to others', async () => {
    await merge(sara, main).expect(201);
    const upload = async (id: number, who: string, more = {}) =>
      request(app.getHttpServer())
        .post(`/tickets/${id}/messages`)
        .set('Authorization', `Bearer ${token(who)}`)
        .field(
          'payload',
          JSON.stringify({
            content: 'With a file',
            expectedCycleId: await cycle(id),
            clientRequestId: randomUUID(),
            ...more,
          }),
        )
        .attach('files', Buffer.from('private log'), 'private.log');
    const saras = await upload(sara, 'sara');
    expect(saras.status).toBe(201);
    const fileId = (saras.body as { attachments: { id: number }[] })
      .attachments[0].id;
    const seen = (await talk(main, 'agent')).records[0] as Row & {
      attachments: { id: number }[];
    };
    expect(seen.attachments[0].id).toBe(fileId);
    const download = `/tickets/attachments/${fileId}/download`;
    await send('get', download, 'agent').expect(200);
    await send('get', download, 'ali').expect(404);
    expect(await text(`/tickets/${main}/attachments`, 'ali')).toBe('[]');
    for (const sendTo of ['ALL', [sara]]) {
      const refused = await upload(main, 'agent', { sendTo });
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({
        message:
          "Files can only go to this ticket's own requester. Send the message to the others without files.",
      });
    }
    expect((await upload(main, 'agent')).status).toBe(201);
  });

  it('keeps live screens in step without waking the other requester', async () => {
    await merge(sara, main).expect(201);
    await settle();
    const ali = await connect('ali', main);
    const agent = await connect('agent', main);
    const saraPage = await connect('sara', sara);
    expect((await say(sara, 'sara', 'Any news?')).status).toBe(201);
    await waitFor(() => agent.includes(main) && saraPage.includes(sara));
    await settle();
    expect(ali).toEqual([]);
    saraPage.length = 0;
    expect((await say(main, 'ali', 'Me too')).status).toBe(201);
    await waitFor(() => ali.includes(main));
    await settle();
    expect(saraPage).toEqual([]);
    await send('patch', `/tickets/${main}/status`, 'agent', {
      status: 'WAITING_FOR_EMPLOYEE',
      message: 'Which server?',
    }).expect(200);
    await waitFor(() => saraPage.includes(sara));
    const seen = await detail(sara, 'sara');
    expect(seen.status).toBe('IN_PROGRESS');
    expect(seen.handledTogether?.status).toBe('WAITING_FOR_EMPLOYEE');
    expect(await text(`/tickets/${sara}`, 'sara')).not.toContain(
      'Which server',
    );
    expect(await told(sara, 'WAITING_FOR_EMPLOYEE')).toEqual([]);
  });

  it('resolves the followers together, and each can rate, close or reopen only their own', async () => {
    const omar = await ticket('omar', {
      status: 'NEW',
      team: null,
      agent: null,
    });
    await merge(sara, main).expect(201);
    await merge(omar, main).expect(201);
    await resolve(main).expect(200);
    for (const [id, who] of [
      [sara, 'sara'],
      [omar, 'omar'],
    ] as const) {
      const after = await row(id);
      expect(after).toMatchObject({ status: 'RESOLVED', mergedIntoId: main });
      expect(after.workCycles[0]).toMatchObject({
        outcome: 'RESOLVED',
        resolutionSummary: 'The mail relay was restarted',
        resolvedWithCycleId: await cycle(main),
      });
      const seen = await text(`/tickets/${id}`, who);
      expect(seen).toContain('The mail relay was restarted');
      expect(seen).not.toContain(users.ali.displayName);
      expect(await told(id, 'RESOLVED')).toContain(who);
    }
    expect((await detail(sara, 'sara')).handledTogether).toBeNull();
    await send('put', `/tickets/${sara}/rating`, 'sara', { score: 1 }).expect(
      200,
    );
    expect(await told(sara, 'LOW_RATING')).toEqual(['manager']);
    expect(await read(`/tickets/${sara}/rating`, 'manager')).toMatchObject({
      visible: true,
      rating: { score: 1 },
    });
    const { teams, period, ratings } = await app
      .get(AnalyticsService)
      .overview({ days: '7' }, new Date(Date.now() + 1000));
    const teamName = async (id: number) =>
      (await db.team.findUniqueOrThrow({ where: { id } })).name;
    const resolvedBy = async (id: number) => {
      const name = await teamName(id);
      return teams.rows.find((team) => team.name === name)?.resolved;
    };
    expect(await resolvedBy(mail.id)).toBe(1);
    expect(await resolvedBy(network.id)).toBe(0);
    expect(period.resolved).toBeGreaterThanOrEqual(3);
    const mailName = await teamName(mail.id);
    expect(
      ratings.teams.rows.find((team) => team.name === mailName),
    ).toMatchObject({ count: 1, low: 1 });
    const worked = await read<{ items: { ticketId: number }[] }>(
      '/my-work-history',
      'agent',
    );
    expect(worked.items.map(({ ticketId }) => ticketId)).toEqual([main]);
    await send('patch', `/tickets/${omar}/status`, 'omar', {
      status: 'CLOSED',
    }).expect(200);
    await send('post', `/tickets/${sara}/reopen`, 'sara', {
      reason: 'Still broken for me',
    }).expect(201);
    expect(await row(sara)).toMatchObject({
      status: 'IN_PROGRESS',
      mergedIntoId: null,
      assignedTeamId: network.id,
      assignedAgentId: users.networkAgent.id,
    });
    expect((await row(main)).status).toBe('RESOLVED');
    expect(await told(sara, 'REOPENED')).toEqual(['follower', 'networkAgent']);
    expect(await listed('networkAgent', 'queue=team')).toEqual([sara]);
    await send('post', `/tickets/${main}/reopen`, 'ali', {
      reason: 'Back again',
    }).expect(201);
    expect((await row(omar)).status).toBe('CLOSED');
    await resolve(main).expect(200);
    expect((await row(sara)).status).toBe('IN_PROGRESS');
  });

  it.each(['cancelled', 'declined', 'closed without a reply'] as const)(
    'puts the followers on their own when the main ticket is %s',
    async (end) => {
      const orphan = await ticket('omar', { team: network.id });
      if (end === 'cancelled')
        await db.ticket.update({
          where: { id: main },
          data: { status: 'ASSIGNED' },
        });
      await merge(sara, main).expect(201);
      await merge(orphan, main).expect(201);
      await db.notification.deleteMany({
        where: { ticketId: { in: [main, sara, orphan] } },
      });
      if (end === 'cancelled')
        await send('post', `/tickets/${main}/cancel`, 'ali').expect(201);
      else if (end === 'declined')
        await send('post', `/tickets/${main}/decline`, 'manager', {
          category: 'OUT_OF_SCOPE',
          reason: 'Private to Ali only',
        }).expect(201);
      else {
        const past = new Date('2026-01-01');
        await db.ticket.update({
          where: { id: main },
          data: { status: 'WAITING_FOR_EMPLOYEE', waitingSince: past },
        });
        await db.ticket.update({
          where: { id: main },
          data: { closingWarnedAt: past },
        });
        await app.get(AutoCloseService).runWaitingSweep(new Date());
        expect((await row(main)).status).toBe('CLOSED');
      }
      expect(await row(sara)).toMatchObject({
        status: 'IN_PROGRESS',
        mergedIntoId: null,
        assignedAgentId: users.networkAgent.id,
      });
      expect(await row(orphan)).toMatchObject({
        status: 'NEW',
        mergedIntoId: null,
        assignedTeamId: network.id,
        assignedAgentId: null,
      });
      expect(await told(sara, 'TICKET_UNMERGED')).toEqual([
        'follower',
        'networkAgent',
        'sara',
      ]);
      for (const id of [sara, orphan])
        expect(await told(id, 'TICKET_REACHED_TEAM')).toEqual([
          'networkManager',
        ]);
      expect(
        await db.notification.count({
          where: {
            ticketId: { in: [sara, orphan] },
            actorUserId: { not: null },
          },
        }),
      ).toBe(0);
      const events = await read<{ items: object[] }>(
        `/tickets/${sara}/events`,
        'agent',
      );
      expect(events.items[0]).toMatchObject({
        changedBy: null,
        reason: expect.stringContaining(`Ticket #${main} was`) as unknown,
        mergedInto: { from: { id: main }, to: null },
      });
      for (const body of [
        await text(`/tickets/${sara}`, 'sara'),
        await text('/notifications', 'sara'),
      ])
        for (const secret of ['Private to Ali', users.ali.displayName])
          expect(body).not.toContain(secret);
    },
  );

  it('moves the followers along when the main ticket is merged itself', async () => {
    const third = await ticket('omar');
    await merge(sara, main).expect(201);
    await merge(main, third).expect(201);
    expect((await row(sara)).mergedIntoId).toBe(third);
    expect((await row(main)).mergedIntoId).toBe(third);
    expect(
      (await detail(third, 'agent')).mergedTickets?.map(({ id }) => id),
    ).toEqual([main, sara]);
    expect((await say(sara, 'sara', 'Any news?')).status).toBe(201);
    expect((await talk(third, 'agent')).records[0].origin?.ticketId).toBe(sara);
    await resolve(third).expect(200);
    for (const id of [main, sara])
      expect((await row(id)).status).toBe('RESOLVED');
  });

  it('merges in one order only when two merges cross', async () => {
    const [one, two] = await Promise.all([
      merge(sara, main).then(({ status }) => status),
      merge(main, sara).then(({ status }) => status),
    ]);
    expect([one, two].sort()).toEqual([201, 409]);
    const rows = [await row(main), await row(sara)];
    expect(rows.filter(({ mergedIntoId }) => mergedIntoId)).toHaveLength(1);
  });

  it('keeps exports and erasure to the person’s own ticket', async () => {
    await merge(sara, main).expect(201);
    await say(sara, 'sara', 'Sara private words');
    await say(main, 'ali', 'Ali private words');
    await say(main, 'agent', 'For everyone', { sendTo: 'ALL' });
    const viewer = (name: string) => ({
      id: users[name].id,
      role: users[name].role,
    });
    const own = async (name: string) =>
      (
        await ticketsJsonl(
          db,
          viewer(name),
          { requesterId: users[name].id },
          false,
        )
      ).jsonl;
    const aliExport = await own('ali');
    const saraExport = await own('sara');
    expect(aliExport).toContain('Ali private words');
    expect(saraExport).toContain('Sara private words');
    for (const secret of ['Sara private', users.sara.displayName, 'Only sara'])
      expect(aliExport).not.toContain(secret);
    for (const secret of ['Ali private', users.ali.displayName, 'Only ali'])
      expect(saraExport).not.toContain(secret);
    await expect(
      personZip(db, app.get(AttachmentStorage), users.sara.id, {
        notes: false,
        viewer: viewer('sara'),
        cap: 100,
        own: true,
      }),
    ).resolves.toBeDefined();
    await resolve(main).expect(200);
    await db.$transaction(async (tx) =>
      expect(
        await anonymizeTicket(tx, main, await formerUserId(tx), new Date(), {
          evenIfOpen: true,
        }),
      ).toBe(true),
    );
    expect(
      (await talk(sara, 'sara')).records.map(({ content }) => content),
    ).toEqual(['Sara private words', 'For everyone']);
  });
});
