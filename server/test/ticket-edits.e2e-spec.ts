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
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { User, UserRole } from '../generated/prisma/client';

type Detail = Record<string, unknown> & {
  title: string;
  description: string;
  updatedAt: string;
  form: { formVersionId: number; answers: Record<string, unknown> };
};
type Change = {
  field: string;
  question: string | null;
  before: string | null;
  after: string | null;
  changedBy: { displayName: string } | null;
};
type Refusal = {
  message: string;
  code?: string;
  conflicts?: { field: string; changedBy: { displayName: string } | null }[];
};

describe('Two people editing one ticket (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let users: Record<string, User>;
  let categoryId: number, regionId: number, teamId: number;
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (name: string) =>
    `Bearer ${jwt.sign({ sub: users[name].id, sid: sessions[name], sessionVersion: users[name].sessionVersion })}`;
  const server = () => request(app.getHttpServer());
  const createTicket = async (body: object = {}) =>
    (
      await server()
        .post('/tickets')
        .set('Authorization', auth('employee'))
        .send({
          clientRequestId: randomUUID(),
          title: 'Printer is jammed',
          description: 'The printer on floor two keeps jamming.',
          categoryId,
          allRegions: false,
          allDepartments: true,
          affectedRegionIds: [regionId],
          affectedDepartmentIds: [],
          ...body,
        })
    ).body as { id: number };
  const getTicket = async (id: number, name = 'manager') =>
    (
      await server()
        .get(`/tickets/${id}`)
        .set('Authorization', auth(name))
        .expect(200)
    ).body as Detail;
  const edit = (id: number, name: string, body: object) =>
    server()
      .patch(`/tickets/${id}`)
      .set('Authorization', auth(name))
      .send(body);
  const changes = async (id: number, name = 'manager') => {
    const { body } = await server()
      .get(`/tickets/${id}/changes`)
      .set('Authorization', auth(name))
      .expect(200);
    return (body as unknown as { items: Change[] }).items;
  };
  const own = (id: number) =>
    db.ticket.update({
      where: { id },
      data: {
        assignedTeamId: teamId,
        assignedAgentId: users.agent.id,
        status: 'ASSIGNED',
      },
    });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
  });
  afterAll(async () => {
    await app?.close();
  });
  afterEach(async () => {
    await removeFixtures(db, {
      users: Object.values(users ?? {}).map((user) => user.id),
      teams: [teamId],
      categories: [categoryId],
      regions: [regionId],
    });
  });

  beforeEach(async () => {
    const prefix = randomUUID().slice(0, 8);
    regionId = (await db.region.create({ data: { name: `r-${prefix}` } })).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Printers ${prefix}` } })
    ).id;
    users = {};
    for (const [name, role] of Object.entries({
      employee: UserRole.EMPLOYEE,
      manager: UserRole.MANAGER,
      lead: UserRole.AGENT,
      agent: UserRole.AGENT,
      stranger: UserRole.EMPLOYEE,
    })) {
      sessions[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessions[name] } },
          displayName: `${name}-${prefix}`,
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused-test-hash',
          activatedAt: new Date(),
          role,
          regionId,
        },
      });
    }
    teamId = (
      await db.team.create({
        data: {
          name: `Desk ${prefix}`,
          scope: 'GLOBAL',
          members: {
            create: [{ userId: users.lead.id }, { userId: users.agent.id }],
          },
          managers: { create: [{ managerId: users.manager.id }] },
        },
      })
    ).id;
  });

  it('saves both edits when they touch different fields', async () => {
    const { id } = await createTicket();
    await own(id);
    const seen = await getTicket(id);
    await edit(id, 'agent', {
      title: 'Printer on floor two jams',
      base: { title: seen.title },
    }).expect(200);
    await edit(id, 'manager', {
      description: 'It jams with thick paper.',
      base: { description: seen.description },
    }).expect(200);
    await edit(id, 'manager', {
      priority: 'HIGH',
      base: { priority: 'MEDIUM' },
    }).expect(200);
    expect(await getTicket(id)).toMatchObject({
      title: 'Printer on floor two jams',
      description: 'It jams with thick paper.',
      priority: 'HIGH',
    });
    expect(await changes(id)).toMatchObject([
      {
        field: 'DESCRIPTION',
        before: 'The printer on floor two keeps jamming.',
        after: 'It jams with thick paper.',
        changedBy: { displayName: users.manager.displayName },
      },
      {
        field: 'TITLE',
        before: 'Printer is jammed',
        after: 'Printer on floor two jams',
        changedBy: { displayName: users.agent.displayName },
      },
    ]);
  });

  it('keeps a colleague’s change when an untouched field is sent along', async () => {
    const { id } = await createTicket();
    await own(id);
    const seen = await getTicket(id);
    await edit(id, 'agent', {
      title: 'New title',
      base: { title: seen.title },
    }).expect(200);
    await edit(id, 'manager', {
      title: seen.title,
      description: 'New description',
      base: { title: seen.title, description: seen.description },
    }).expect(200);
    expect(await getTicket(id)).toMatchObject({
      title: 'New title',
      description: 'New description',
    });
  });

  it('saves nothing and names the field and person when both changed it differently', async () => {
    const { id } = await createTicket();
    await own(id);
    const seen = await getTicket(id);
    await edit(id, 'agent', {
      title: 'Agent title',
      base: { title: seen.title },
    }).expect(200);
    const mine = {
      title: 'Manager title',
      description: 'Manager description',
      base: { title: seen.title, description: seen.description },
    };
    const refused = (await edit(id, 'manager', mine).expect(409))
      .body as unknown as Refusal;
    expect(refused).toMatchObject({
      code: 'TICKET_FIELDS_CHANGED',
      message: `${users.agent.displayName} also changed the title. Choose which version to keep. Nothing was saved yet.`,
      conflicts: [
        {
          field: 'title',
          changedBy: { displayName: users.agent.displayName },
        },
      ],
    });
    expect((await getTicket(id)).description).toBe(seen.description);
    await edit(id, 'manager', {
      ...mine,
      base: { ...mine.base, title: 'Agent title' },
    }).expect(200);
    expect(await changes(id)).toMatchObject([
      { field: 'TITLE', before: 'Agent title', after: 'Manager title' },
      { field: 'DESCRIPTION' },
      { field: 'TITLE', before: seen.title, after: 'Agent title' },
    ]);
  });

  it('lets exactly one of two simultaneous edits of the same field win', async () => {
    const { id } = await createTicket();
    await own(id);
    const { title } = await getTicket(id);
    const answers = await Promise.all(
      ['agent', 'manager', 'lead'].map((name) =>
        edit(id, name, { title: `From ${name}`, base: { title } }),
      ),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
    expect(await changes(id)).toHaveLength(1);
  });

  it('accepts the same change made twice and records it once', async () => {
    const { id } = await createTicket();
    await own(id);
    const { title } = await getTicket(id);
    for (const name of ['agent', 'manager'])
      await edit(id, name, { title: 'Same', base: { title } }).expect(200);
    expect(await changes(id)).toHaveLength(1);
  });

  it('changes nothing when nothing was changed', async () => {
    const { id } = await createTicket();
    await own(id);
    const seen = await getTicket(id);
    await edit(id, 'manager', {
      title: seen.title,
      base: { title: seen.title },
    }).expect(200);
    expect((await getTicket(id)).updatedAt).toBe(seen.updatedAt);
    expect(await changes(id)).toEqual([]);
  });

  it('compares regions, departments and tags as whole lists and records their names', async () => {
    const [cairo, tag] = [
      await db.region.create({ data: { name: `cairo-${randomUUID()}` } }),
      await db.ticketTag.create({ data: { name: `tag-${randomUUID()}` } }),
    ];
    const { id } = await createTicket();
    await own(id);
    const region = await db.region.findUniqueOrThrow({
      where: { id: regionId },
    });
    const base = {
      allRegions: false,
      affectedRegionIds: [regionId],
      tagIds: [],
    };
    await edit(id, 'agent', {
      allRegions: false,
      affectedRegionIds: [cairo.id],
      base,
    }).expect(200);
    await edit(id, 'manager', { tagIds: [tag.id], base }).expect(200);
    await edit(id, 'manager', {
      allRegions: true,
      affectedRegionIds: [],
      base,
    }).expect(409);
    expect(await changes(id)).toMatchObject([
      { field: 'TAGS', before: null, after: tag.name },
      { field: 'REGIONS', before: region.name, after: cairo.name },
    ]);
    await db.ticket.delete({ where: { id } });
    await db.region.delete({ where: { id: cairo.id } });
    await db.ticketTag.delete({ where: { id: tag.id } });
  });

  describe('with category questions', () => {
    let formVersionId: number, otherCategory: number;
    beforeEach(async () => {
      formVersionId = (
        await db.categoryFormVersion.create({
          data: {
            categoryId,
            version: 1,
            fields: [
              {
                key: 'asset',
                label: 'Asset tag',
                type: 'TEXT',
                required: true,
              },
              { key: 'floor', label: 'Floor', type: 'NUMBER', required: false },
              {
                key: 'spare',
                label: 'Spare?',
                type: 'CHECKBOX',
                required: false,
              },
            ],
          },
        })
      ).id;
      otherCategory = (
        await db.ticketCategory.create({
          data: { name: `Laptops ${randomUUID().slice(0, 8)}` },
        })
      ).id;
    });
    afterEach(async () => {
      await db.ticket.updateMany({
        where: { categoryId: otherCategory },
        data: { categoryId },
      });
      await db.ticketCategory.delete({ where: { id: otherCategory } });
    });
    const started = { asset: 'A-1', floor: 2 };

    it('merges answers question by question', async () => {
      const { id } = await createTicket({
        formVersionId,
        formAnswers: started,
      });
      await own(id);
      const base = { categoryId, formAnswers: started };
      await edit(id, 'agent', {
        formVersionId,
        formAnswers: { asset: 'A-2', floor: 2 },
        base,
      }).expect(200);
      await edit(id, 'manager', {
        formVersionId,
        formAnswers: { asset: 'A-1', floor: 3, spare: true },
        base,
      }).expect(200);
      expect((await getTicket(id)).form.answers).toEqual({
        asset: 'A-2',
        floor: 3,
        spare: true,
      });
      const refused = await edit(id, 'manager', {
        formVersionId,
        formAnswers: { asset: 'A-9', floor: 2 },
        base,
      }).expect(409);
      expect(refused.body).toMatchObject({
        message: `${users.agent.displayName} also changed the answer to "Asset tag". Choose which version to keep. Nothing was saved yet.`,
        conflicts: [{ field: 'answer:asset' }],
      });
      expect(await changes(id)).toMatchObject([
        { field: 'ANSWER', question: 'Floor', before: '2', after: '3' },
        { field: 'ANSWER', question: 'Spare?', before: null, after: 'Yes' },
        { field: 'ANSWER', question: 'Asset tag', before: 'A-1', after: 'A-2' },
      ]);
    });

    it('asks about the category when the answers belong to one a colleague replaced', async () => {
      const { id } = await createTicket({
        formVersionId,
        formAnswers: started,
      });
      await own(id);
      const base = { categoryId, formAnswers: started };
      await edit(id, 'agent', {
        categoryId: otherCategory,
        base: { categoryId },
      }).expect(200);
      await edit(id, 'manager', {
        title: 'Still fine',
        formVersionId,
        formAnswers: started,
        base: { ...base, title: 'Printer is jammed' },
      }).expect(200);
      const refused = await edit(id, 'manager', {
        formVersionId,
        formAnswers: { asset: 'A-3' },
        base,
      }).expect(409);
      expect(refused.body).toMatchObject({
        conflicts: [{ field: 'category' }],
      });
      await edit(id, 'manager', {
        categoryId,
        formVersionId,
        formAnswers: { asset: 'A-3' },
        base: { categoryId: otherCategory, formAnswers: {} },
      }).expect(200);
      expect((await getTicket(id)).form.answers).toEqual({ asset: 'A-3' });
    });
  });

  it('refuses a status or assignment change only when that itself changed', async () => {
    const { id } = await createTicket();
    await own(id);
    const patch = (path: string, name: string, body: object) =>
      server()
        .patch(`/tickets/${id}/${path}`)
        .set('Authorization', auth(name))
        .send(body);
    await db.ticket.update({ where: { id }, data: { title: 'Edited' } });
    await patch('status', 'agent', {
      status: 'IN_PROGRESS',
      expectedStatus: 'ASSIGNED',
    }).expect(200);
    const stale = await patch('status', 'agent', {
      status: 'BLOCKED',
      expectedStatus: 'ASSIGNED',
    }).expect(409);
    expect((stale.body as unknown as Refusal).message).toContain(
      'changed the status',
    );
    await patch('assignment', 'manager', {
      teamId,
      agentId: users.lead.id,
      expectedTeamId: teamId,
      expectedAgentId: users.agent.id,
    }).expect(200);
    await patch('assignment', 'manager', {
      teamId,
      agentId: null,
      expectedTeamId: teamId,
      expectedAgentId: users.agent.id,
    }).expect(409);
    await server()
      .post(`/tickets/${id}/decline`)
      .set('Authorization', auth('manager'))
      .send({
        category: 'OTHER',
        reason: 'Not something we do.',
        expectedStatus: 'ASSIGNED',
      })
      .expect(409);
    const bulk = await server()
      .post('/tickets/bulk')
      .set('Authorization', auth('manager'))
      .send({
        action: 'priority',
        priority: 'LOW',
        tickets: [{ id, expectedPriority: 'HIGH' }],
      });
    expect(bulk.body).toMatchObject({ failed: 1 });
  });

  it('shows the history to people who can read the ticket, and keeps it unchangeable', async () => {
    const { id } = await createTicket();
    await edit(id, 'employee', { title: 'Mine', base: {} }).expect(200);
    expect(await changes(id, 'employee')).toMatchObject([{ field: 'TITLE' }]);
    await server()
      .get(`/tickets/${id}/changes`)
      .set('Authorization', auth('stranger'))
      .expect(404);
    await expect(
      db.$executeRaw`UPDATE "TicketChange" SET "before" = 'x' WHERE "ticketId" = ${id}`,
    ).rejects.toThrow();
  });

  it('moves "last activity" when only tags or regions changed', async () => {
    const { id } = await createTicket();
    await own(id);
    const past = new Date(Date.now() - 86400000);
    await db.ticket.update({
      where: { id },
      data: { lastActivityAt: past, requesterActivityAt: past },
    });
    await edit(id, 'manager', {
      allRegions: true,
      affectedRegionIds: [],
      base: { allRegions: false, affectedRegionIds: [regionId] },
    }).expect(200);
    const row = await db.ticket.findUniqueOrThrow({ where: { id } });
    expect(row.lastActivityAt.getTime()).toBeGreaterThan(past.getTime());
    expect(row.requesterActivityAt.getTime()).toBeGreaterThan(past.getTime());
  });
});
