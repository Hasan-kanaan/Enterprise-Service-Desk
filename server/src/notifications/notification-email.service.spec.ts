import { UserRole } from '../../generated/prisma/client';
import { notificationTypesForRole } from './notification-preferences';
import type { MailProvider } from '../auth/mail.provider';
import type { PrismaService } from '../prisma/prisma.service';
import {
  NOTIFICATION_EMAIL_LEASE_MS,
  NOTIFICATION_EMAIL_MAX_ATTEMPTS,
  NOTIFICATION_EMAIL_RETRY_DELAYS_MS,
} from './notification-email.config';
import { NotificationEmailService } from './notification-email.service';
import { notificationEmail } from './notification-email.templates';
import {
  createUnsubscribeToken,
  verifyUnsubscribeToken,
} from './notification-unsubscribe';

const now = new Date('2026-12-06T12:00:00.000Z');
const row = (overrides: Record<string, unknown> = {}) => ({
  attempts: 1,
  status: 'PENDING',
  notification: {
    type: 'SUPPORT_MESSAGE',
    ticketId: 142,
    subtaskId: null,
    readAt: null,
    actor: { displayName: 'Ada Agent' },
    recipient: {
      id: 10,
      email: 'maya@example.test',
      role: 'EMPLOYEE',
      status: 'ACTIVE',
      activatedAt: new Date(),
    },
    ...overrides,
  },
});

describe('NotificationEmailService', () => {
  const queryRaw = jest.fn();
  const claimUpdate = jest.fn();
  const findUnique = jest.fn();
  const findPreference = jest.fn();
  const updateMany = jest.fn();
  const sendNotification = jest.fn();
  const ticketCount = jest.fn();
  const prisma = {
    $transaction: (fn: (db: unknown) => unknown) =>
      fn({
        $queryRaw: queryRaw,
        notificationEmail: { updateMany: claimUpdate },
      }),
    notificationEmail: { findUnique, updateMany },
    notificationPreference: { findUnique: findPreference },
    ticket: { count: ticketCount },
  } as unknown as PrismaService;
  const service = new NotificationEmailService(prisma, {
    sendNotification,
  } as unknown as MailProvider);

  beforeEach(() => {
    jest.resetAllMocks();
    queryRaw.mockResolvedValue([{ id: 7 }]);
    findUnique.mockResolvedValue(row());
    findPreference.mockResolvedValue(null);
    sendNotification.mockResolvedValue(undefined);
    ticketCount.mockResolvedValue(1);
  });

  it('claims due rows with a lease before sending', async () => {
    await service.runBatch(now);
    expect(claimUpdate).toHaveBeenCalledWith({
      where: { id: { in: [7] } },
      data: {
        attempts: { increment: 1 },
        nextAttemptAt: new Date(now.getTime() + NOTIFICATION_EMAIL_LEASE_MS),
      },
    });
  });

  it('does nothing when no email is due', async () => {
    queryRaw.mockResolvedValue([]);
    expect(await service.runBatch(now)).toEqual({
      sent: 0,
      skipped: 0,
      retry: 0,
      failed: 0,
    });
    expect(claimUpdate).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('sends the summary email and records it as sent', async () => {
    expect((await service.runBatch(now)).sent).toBe(1);
    expect(sendNotification).toHaveBeenCalledWith(
      'maya@example.test',
      'Ada Agent from support replied on ticket #142',
      expect.objectContaining({
        text: expect.stringContaining('/tickets/142') as string,
      }),
      expect.objectContaining({
        'List-Unsubscribe': expect.stringContaining('/unsubscribe') as string,
      }),
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 7, status: 'PENDING' },
      data: expect.objectContaining({ status: 'SENT' }) as object,
    });
  });

  it.each([
    ['already read in the app', row({ readAt: new Date() }), null],
    [
      'recipient deactivated',
      row({
        recipient: { ...row().notification.recipient, status: 'INACTIVE' },
      }),
      null,
    ],
    [
      'recipient never activated',
      row({
        recipient: { ...row().notification.recipient, activatedAt: null },
      }),
      null,
    ],
    ['email turned off after queueing', row(), { email: false }],
  ])('skips without sending when %s', async (_label, value, preference) => {
    findUnique.mockResolvedValue(value);
    findPreference.mockResolvedValue(preference);
    expect((await service.runBatch(now)).skipped).toBe(1);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 7, status: 'PENDING' },
      data: expect.objectContaining({ status: 'SKIPPED' }) as object,
    });
  });

  it('skips a ticket email for someone who can no longer read the ticket', async () => {
    ticketCount.mockResolvedValue(0);
    expect((await service.runBatch(now)).skipped).toBe(1);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 7, status: 'PENDING' },
      data: expect.objectContaining({ status: 'SKIPPED' }) as object,
    });
  });

  it('schedules a retry with backoff after a delivery failure', async () => {
    findUnique.mockResolvedValue({ ...row(), attempts: 2 });
    sendNotification.mockRejectedValue(new Error('SMTP down'));
    expect((await service.runBatch(now)).retry).toBe(1);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 7, status: 'PENDING' },
      data: {
        lastError: 'Error',
        nextAttemptAt: new Date(
          now.getTime() + NOTIFICATION_EMAIL_RETRY_DELAYS_MS[1],
        ),
      },
    });
  });

  it('gives up after the last attempt without recording error text', async () => {
    findUnique.mockResolvedValue({
      ...row(),
      attempts: NOTIFICATION_EMAIL_MAX_ATTEMPTS,
    });
    sendNotification.mockRejectedValue(
      new Error('550 maya@example.test rejected'),
    );
    expect((await service.runBatch(now)).failed).toBe(1);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 7, status: 'PENDING' },
      data: { status: 'FAILED', lastError: 'Error' },
    });
  });
});

describe('notificationEmail', () => {
  it('escapes names and routes subtasks for support staff', () => {
    const { subject, content } = notificationEmail(
      {
        type: 'SUBTASK_ASSIGNED',
        ticketId: 9,
        subtaskId: 31,
        actorName: '<b>Eve</b>',
      },
      'AGENT',
      {
        app: 'https://desk.example.test',
        api: null,
        unsubscribeToken: 'tok.sig',
      },
    );
    expect(subject).toBe('<b>Eve</b> assigned you a subtask on ticket #9');
    expect(content.html).toContain('&lt;b&gt;Eve&lt;/b&gt;');
    expect(content.html).not.toContain('<b>Eve</b>');
    expect(content.text).toContain(
      'https://desk.example.test/work/subtasks/31',
    );
    expect(content.text).toContain(
      'https://desk.example.test/profile#notification-settings',
    );
    expect(content.text).toContain(
      'https://desk.example.test/unsubscribe#token=tok.sig',
    );
  });

  it('adds RFC 8058 one-click headers when the API URL is known', () => {
    const urls = {
      app: 'https://desk.example.test',
      api: 'https://api.example.test',
      unsubscribeToken: 'tok.sig',
    };
    const n = {
      type: 'RESOLVED',
      ticketId: 1,
      subtaskId: null,
      actorName: null,
    } as const;
    expect(notificationEmail(n, 'EMPLOYEE', urls).headers).toEqual({
      'List-Unsubscribe':
        '<https://api.example.test/notifications/unsubscribe?token=tok.sig>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(
      notificationEmail(n, 'EMPLOYEE', { ...urls, api: null }).headers,
    ).toEqual({
      'List-Unsubscribe':
        '<https://desk.example.test/unsubscribe#token=tok.sig>',
    });
  });
});

describe('decline emails', () => {
  const urls = {
    app: 'https://desk.example.test',
    api: 'https://api.example.test',
    unsubscribeToken: 'tok.sig',
  };
  const n = {
    type: 'TICKET_DECLINED',
    ticketId: 7,
    subtaskId: null,
    actorName: 'Dana',
    declineCategory: 'AGAINST_POLICY',
  } as const;

  it('names the category, links the request and offers no unsubscribe', () => {
    const { subject, content, headers } = notificationEmail(
      n,
      'EMPLOYEE',
      urls,
    );
    expect(subject).toMatch(/^Support declined ticket #7 \(Against policy\)\./);
    expect(content.text).toContain('https://desk.example.test/tickets/7');
    expect(content.text).toMatch(/always sent/);
    expect(content.text).not.toMatch(/unsubscribe/i);
    expect(content.html).not.toMatch(/unsubscribe/i);
    expect(headers).toEqual({});
  });

  it('words it for a watcher, still without an opt-out', () => {
    const { subject, headers } = notificationEmail(
      { ...n, watching: true },
      'EMPLOYEE',
      urls,
    );
    expect(subject).toBe(
      'Support declined ticket #7, which you follow (Against policy). Open it to read why',
    );
    expect(headers).toEqual({});
  });

  it('is never offered as an email setting', () => {
    for (const role of Object.values(UserRole))
      expect(notificationTypesForRole(role)).not.toContain('TICKET_DECLINED');
  });
});

describe('unsubscribe tokens', () => {
  const claim = { userId: 10, type: 'SUPPORT_MESSAGE' } as const;

  it('round-trips a signed claim', () => {
    expect(verifyUnsubscribeToken(createUnsubscribeToken(claim))).toEqual(
      claim,
    );
  });

  it('rejects tampered, malformed and expired tokens', () => {
    const token = createUnsubscribeToken(claim);
    const [payload, signature] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ u: 11, t: 'SUPPORT_MESSAGE', e: 9999999999 }),
    ).toString('base64url');
    for (const bad of [
      `${forged}.${signature}`,
      `${payload}.${signature.slice(0, -2)}xx`,
      `${payload}`,
      `${token}.extra`,
      '',
      undefined,
      'x'.repeat(600),
    ])
      expect(verifyUnsubscribeToken(bad)).toBeNull();
    const old = createUnsubscribeToken(claim, new Date('2020-01-01'));
    expect(verifyUnsubscribeToken(old)).toBeNull();
  });
});
