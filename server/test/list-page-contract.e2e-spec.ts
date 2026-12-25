import type { NestExpressApplication } from '@nestjs/platform-express';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import request from './http-test';
import { AppModule } from '../src/app.module';
import { MailProvider } from '../src/auth/mail.provider';
import { jwtConstants } from '../src/auth/auth.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { User } from '../generated/prisma/client';
import { configureTestSecurity } from './security-test-app';
import { FakeMailProvider } from './fake-mail.provider';
import { removeFixtures } from './fixture-cleanup';

/**
 * QA R1: the redesigned list pages ask for numbered pages (page, pageSize).
 * These are the exact first-page requests the client's list pages send
 * (client/src/hooks/useNumberedList.ts and listCompanyKnowledge): the server
 * must accept every one and answer with the numbered-page shape. The browser
 * suite runs against fake routes, so only this test pins the real contract.
 */
describe('List pages: the numbered-page requests the client sends', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let superAdmin: User;
  const session = randomUUID();
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const get = (path: string) =>
    request(app.getHttpServer())
      .get(path)
      .set(
        'Authorization',
        `Bearer ${jwt.sign({
          sub: superAdmin.id,
          sid: session,
          sessionVersion: superAdmin.sessionVersion,
        })}`,
      );

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .compile();
    app = module.createNestApplication({ bodyParser: false });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
    const prefix = randomUUID().slice(0, 8);
    superAdmin = await db.user.create({
      data: {
        sessions: { create: { id: session } },
        displayName: `list-contract-${prefix}`,
        email: `list-contract-${prefix}@test.invalid`,
        password: 'unused',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        activatedAt: new Date(),
      },
    });
  });
  afterAll(async () => {
    try {
      if (db && superAdmin)
        await removeFixtures(db, { users: [superAdmin.id] });
    } finally {
      await app?.close();
    }
  });

  it.each([
    ['All tickets', '/tickets?queue=all&active=true&page=1&pageSize=20'],
    ['My Requests', '/tickets?queue=requests&page=1&pageSize=20'],
    ['Accounts', '/users?page=1&pageSize=20'],
    ['Audit log', '/audit-events?page=1&pageSize=20'],
    ['Notifications', '/notifications?page=1&pageSize=20'],
    ['Approvals', '/approvals?page=1&pageSize=20'],
    ['Waiting approvals', '/admin/approvals?page=1&pageSize=20'],
    ['Help center', '/help/articles?page=1&pageSize=20'],
    ['Company knowledge', '/company-knowledge/documents?page=1&pageSize=20'],
  ])('%s: %s', async (_page, path) => {
    const response = await get(path).expect(200);
    expect(response.body).toMatchObject({
      items: expect.any(Array) as unknown,
      total: expect.any(Number) as unknown,
      page: 1,
      pageSize: 20,
    });
  });

  it('still refuses parameters an endpoint does not know', async () => {
    await get('/users?page=1&pageSize=20&unknown=1').expect(400);
  });
});
