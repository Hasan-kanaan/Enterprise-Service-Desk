import { MailProvider } from '../src/auth/mail.provider';
import { FakeMailProvider } from './fake-mail.provider';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from './http-test';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { removeFixtures } from './fixture-cleanup';
import { jwtConstants } from '../src/auth/auth.constants';
import { User, UserRole } from '../generated/prisma/client';

type Form = { id: number; version: number; fields: { key: string }[] };
type Submission = {
  formVersionId: number;
  version: number;
  fields: { key: string; label: string }[];
  answers: Record<string, unknown>;
  category: { id: number };
};

describe('Category forms (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let users: Record<string, User>;
  let laptop: number, network: number, regionId: number;
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (name: string) =>
    `Bearer ${jwt.sign({ sub: users[name].id, sid: sessions[name], sessionVersion: users[name].sessionVersion })}`;
  const server = () => request(app.getHttpServer());
  const saveForm = (categoryId: number, body: object, name = 'admin') =>
    server()
      .put(`/ticket-configuration/categories/${categoryId}/form`)
      .set('Authorization', auth(name))
      .send(body);
  const createTicket = (body: object) =>
    server()
      .post('/tickets')
      .set('Authorization', auth('employee'))
      .send({
        clientRequestId: randomUUID(),
        title: 'New laptop',
        description: 'I am starting next month and need a laptop.',
        categoryId: laptop,
        allRegions: false,
        allDepartments: true,
        affectedRegionIds: [regionId],
        affectedDepartmentIds: [],
        ...body,
      });
  const getTicket = async (id: number, name = 'employee') =>
    (
      await server()
        .get(`/tickets/${id}`)
        .set('Authorization', auth(name))
        .expect(200)
    ).body as {
      form: Submission | null;
      formHistory: Submission[];
      priority: string;
    };
  const laptopForm = {
    hint: 'New or replacement laptops and docks.',
    fields: [
      {
        label: 'Model',
        type: 'DROPDOWN',
        required: true,
        options: ['13"', '15"'],
      },
      { label: 'Needed by', type: 'DATE', required: true },
      { label: 'Notes', type: 'TEXT', required: false },
    ],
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
    await app.init();
    db = app.get(PrismaService);
  });
  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    const prefix = randomUUID().slice(0, 8);
    regionId = (await db.region.create({ data: { name: `r-${prefix}` } })).id;
    laptop = (
      await db.ticketCategory.create({ data: { name: `Laptop ${prefix}` } })
    ).id;
    network = (
      await db.ticketCategory.create({ data: { name: `Network ${prefix}` } })
    ).id;
    users = {};
    for (const [name, role] of Object.entries({
      employee: UserRole.EMPLOYEE,
      admin: UserRole.ADMIN,
      agent: UserRole.AGENT,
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
  });

  afterEach(async () => {
    await removeFixtures(db, {
      users: Object.values(users).map((user) => user.id),
      categories: [laptop, network],
      regions: [regionId],
    });
  });

  it('lets only admins edit forms, and versions every change', async () => {
    await saveForm(laptop, laptopForm, 'employee').expect(403);
    const first = (await saveForm(laptop, laptopForm).expect(200)).body as {
      hint: string;
      form: Form;
    };
    expect(first.hint).toBe(laptopForm.hint);
    expect(first.form.version).toBe(1);
    expect(first.form.fields.map((f) => f.key)).toEqual(['f1', 'f2', 'f3']);
    // Saving the same questions again does not add a version.
    const same = (await saveForm(laptop, laptopForm).expect(200)).body as {
      form: Form;
    };
    expect(same.form.id).toBe(first.form.id);
    await saveForm(laptop, {
      fields: [{ label: 'Bad', type: 'DROPDOWN', required: true, options: [] }],
    }).expect(400);
    const options = (
      await server()
        .get('/ticket-options')
        .set('Authorization', auth('employee'))
        .expect(200)
    ).body as {
      categories: {
        id: number;
        hint: string;
        needsApproval: boolean;
        form: { versionId: number } | null;
      }[];
    };
    const option = options.categories.find((c) => c.id === laptop)!;
    expect(option.hint).toBe(laptopForm.hint);
    expect(option.form?.versionId).toBe(first.form.id);
    expect(options.categories.find((c) => c.id === network)!.form).toBeNull();
    expect(option.needsApproval).toBe(false);
    for (const [approvalRule, needsApproval] of [
      ['ANY', true],
      ['ALL', true],
      [null, false],
    ] as const) {
      await db.ticketCategory.update({
        where: { id: laptop },
        data: { approvalRule },
      });
      for (const who of ['employee', 'admin']) {
        const { body } = await server()
          .get('/ticket-options')
          .set('Authorization', auth(who))
          .expect(200);
        const category = body.categories.find((c) => c.id === laptop);
        expect(category).toMatchObject({ needsApproval });
        expect(category).not.toHaveProperty('approvalRule');
      }
    }
  });

  it('validates answers on the server and keeps history across form edits', async () => {
    const v1 = (
      (await saveForm(laptop, laptopForm).expect(200)).body as { form: Form }
    ).form;
    // Missing required answer, unknown version, unknown question, priority from the requester.
    await createTicket({
      formVersionId: v1.id,
      formAnswers: { f1: '15"' },
    }).expect(400);
    await createTicket({ formVersionId: v1.id + 999, formAnswers: {} }).expect(
      409,
    );
    await createTicket({
      formVersionId: v1.id,
      formAnswers: { f1: '15"', f2: '2027-01-04', f9: 'x' },
    }).expect(400);
    await createTicket({
      formVersionId: v1.id,
      formAnswers: { f1: '15"', f2: '2027-01-04' },
      priority: 'CRITICAL',
    }).expect(400);
    const created = (
      await createTicket({
        formVersionId: v1.id,
        formAnswers: { f1: '15"', f2: '2027-01-04', f3: '  ' },
      }).expect(201)
    ).body as { id: number; priority: string };
    expect(created.priority).toBe('MEDIUM');
    let ticket = await getTicket(created.id);
    expect(ticket.form?.answers).toEqual({ f1: '15"', f2: '2027-01-04' });
    expect(ticket.form?.version).toBe(1);

    // The admin edits the form: the old ticket keeps the questions it was asked.
    const v2 = (
      (
        await saveForm(laptop, {
          fields: [{ label: 'Screen size', type: 'NUMBER', required: true }],
        }).expect(200)
      ).body as { form: Form }
    ).form;
    expect(v2.version).toBe(2);
    ticket = await getTicket(created.id);
    expect(ticket.form?.fields.map((f) => f.label)).toEqual([
      'Model',
      'Needed by',
      'Notes',
    ]);
    // Creating against the old version is refused now.
    await createTicket({
      formVersionId: v1.id,
      formAnswers: { f1: '15"', f2: '2027-01-04' },
    }).expect(409);

    // Correcting answers keeps them on v1 and moves the old set to history.
    await server()
      .patch(`/tickets/${created.id}`)
      .set('Authorization', auth('employee'))
      .send({ formAnswers: { f1: '13"', f2: '2027-01-04' } })
      .expect(200);
    ticket = await getTicket(created.id);
    expect(ticket.form?.formVersionId).toBe(v1.id);
    expect(ticket.form?.answers.f1).toBe('13"');
    expect(ticket.formHistory).toHaveLength(1);
    expect(ticket.formHistory[0].answers.f1).toBe('15"');

    // Switching to a category without a form keeps the answers as history only.
    await server()
      .patch(`/tickets/${created.id}`)
      .set('Authorization', auth('employee'))
      .send({ categoryId: network, formVersionId: null })
      .expect(200);
    ticket = await getTicket(created.id);
    expect(ticket.form).toBeNull();
    expect(ticket.formHistory).toHaveLength(2);

    // Requesters cannot change priority.
    await server()
      .patch(`/tickets/${created.id}`)
      .set('Authorization', auth('employee'))
      .send({ priority: 'HIGH' })
      .expect(403);
  });

  it('requires the new form when the category changes', async () => {
    const created = (await createTicket({ categoryId: network }).expect(201))
      .body as { id: number };
    const v1 = (
      (await saveForm(laptop, laptopForm).expect(200)).body as { form: Form }
    ).form;
    await server()
      .patch(`/tickets/${created.id}`)
      .set('Authorization', auth('employee'))
      .send({ categoryId: laptop })
      .expect(409);
    await server()
      .patch(`/tickets/${created.id}`)
      .set('Authorization', auth('employee'))
      .send({ categoryId: laptop, formVersionId: v1.id, formAnswers: {} })
      .expect(400);
    await server()
      .patch(`/tickets/${created.id}`)
      .set('Authorization', auth('employee'))
      .send({
        categoryId: laptop,
        formVersionId: v1.id,
        formAnswers: { f1: '13"', f2: '2027-03-01' },
      })
      .expect(200);
    const ticket = await getTicket(created.id);
    expect(ticket.form?.category.id).toBe(laptop);
  });

  it('never lets stored versions or answers be rewritten', async () => {
    const v1 = (
      (await saveForm(laptop, laptopForm).expect(200)).body as { form: Form }
    ).form;
    await expect(
      db.categoryFormVersion.update({
        where: { id: v1.id },
        data: { fields: [] },
      }),
    ).rejects.toThrow(/immutable/);
    const created = (
      await createTicket({
        formVersionId: v1.id,
        formAnswers: { f1: '15"', f2: '2027-01-04' },
      }).expect(201)
    ).body as { id: number };
    const row = await db.ticketFormSubmission.findFirstOrThrow({
      where: { ticketId: created.id },
    });
    await expect(
      db.ticketFormSubmission.update({
        where: { id: row.id },
        data: { answers: {} },
      }),
    ).rejects.toThrow(/immutable/);
    await expect(
      db.ticketFormSubmission.create({
        data: { ticketId: created.id, formVersionId: v1.id, answers: {} },
      }),
    ).rejects.toThrow();
  });
});
