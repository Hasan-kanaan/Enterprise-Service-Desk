import { JwtService } from '@nestjs/jwt';
import type { Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import {
  NOTIFICATIONS_CHANGED_EVENT,
  NotificationsGateway,
} from './notifications.gateway';
import { parseNotificationChange } from './notification-signal';

const sessionId = (n: number) => `${n}1111111-1111-4111-8111-111111111111`;
const user = (id: number, role = 'EMPLOYEE', overrides = {}) => ({
  id,
  role,
  status: 'ACTIVE',
  activatedAt: new Date(),
  sessionVersion: 0,
  passwordChangeRequired: false,
  ...overrides,
});

describe('NotificationsGateway', () => {
  const verifyAsync = jest.fn();
  const findUnique = jest.fn();
  const findSession = jest.fn();
  const findManyUsers = jest.fn();
  const findManySessions = jest.fn();
  const gateway = new NotificationsGateway(
    { verifyAsync } as unknown as JwtService,
    {
      user: { findUnique, findMany: findManyUsers },
      userSession: { findFirst: findSession, findMany: findManySessions },
    } as unknown as PrismaService,
  );
  const sockets = new Map<string, Socket>();
  let middleware: (socket: Socket, next: (error?: Error) => void) => void;

  const connect = (socket: Socket) =>
    new Promise<void>((resolve, reject) =>
      middleware(socket, (error) => (error ? reject(error) : resolve())),
    );
  const connected = (userId: number) => {
    const socket = {
      data: {
        notificationIdentity: {
          userId,
          sessionId: sessionId(userId),
          sessionVersion: 0,
          expiresAt: Math.floor(Date.now() / 1000) + 60,
        },
      },
      emit: jest.fn(),
      disconnect: jest.fn(),
    } as unknown as Omit<Socket, 'emit' | 'disconnect'> & {
      emit: jest.Mock;
      disconnect: jest.Mock;
    };
    sockets.set(`s${userId}-${sockets.size}`, socket as unknown as Socket);
    return socket;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    sockets.clear();
    verifyAsync.mockResolvedValue({
      sub: 1,
      sid: sessionId(1),
      sessionVersion: 0,
      exp: Math.floor(Date.now() / 1000) + 60,
    });
    findSession.mockResolvedValue({ id: sessionId(1) });
    findManyUsers.mockResolvedValue([user(1), user(2, 'AGENT')]);
    findManySessions.mockResolvedValue([
      { id: sessionId(1), userId: 1 },
      { id: sessionId(2), userId: 2 },
    ]);
    gateway.afterInit({
      use: (fn: typeof middleware) => {
        middleware = fn;
      },
      sockets,
    } as never);
  });

  it.each(['EMPLOYEE', 'AGENT', 'MANAGER', 'ADMIN', 'SUPER_ADMIN'])(
    'accepts an active %s session',
    async (role) => {
      findUnique.mockResolvedValue(user(1, role));
      const socket = {
        handshake: { auth: { token: 'token' } },
        data: {},
      } as unknown as Socket;
      await connect(socket);
      expect(socket.data).toMatchObject({
        notificationIdentity: { userId: 1, sessionId: sessionId(1) },
      });
    },
  );

  it.each([
    ['inactive user', { status: 'INACTIVE' }],
    ['unactivated user', { activatedAt: null }],
    ['stale session version', { sessionVersion: 3 }],
    ['pending password change', { passwordChangeRequired: true }],
  ])('rejects a %s', async (_label, overrides) => {
    findUnique.mockResolvedValue(user(1, 'EMPLOYEE', overrides));
    const socket = {
      handshake: { auth: { token: 'token' } },
      data: {},
    } as unknown as Socket;
    await expect(connect(socket)).rejects.toThrow('Unauthorized');
  });

  it('rejects missing tokens and revoked sessions', async () => {
    findUnique.mockResolvedValue(user(1));
    await expect(
      connect({ handshake: { auth: {} }, data: {} } as unknown as Socket),
    ).rejects.toThrow('Unauthorized');
    findSession.mockResolvedValueOnce(null);
    await expect(
      connect({
        handshake: { auth: { token: 'token' } },
        data: {},
      } as unknown as Socket),
    ).rejects.toThrow('Unauthorized');
  });

  it('disconnects a socket that reached the connection handler unauthenticated', () => {
    const disconnect = jest.fn();
    gateway.handleConnection({ data: {}, disconnect } as never);
    expect(disconnect).toHaveBeenCalledWith(true);
  });

  it('signals only the listed recipients, with no notification content', async () => {
    const mine = connected(1);
    const otherTab = connected(1);
    const someoneElse = connected(2);
    await gateway.publish([1], 'created');
    for (const socket of [mine, otherTab])
      expect(socket.emit).toHaveBeenCalledWith(NOTIFICATIONS_CHANGED_EVENT, {
        kind: 'created',
      });
    expect(someoneElse.emit).not.toHaveBeenCalled();
    expect(findManyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [1] } } }),
    );
  });

  it('skips the database when no listed recipient is connected', async () => {
    connected(2);
    await gateway.publish([1], 'read');
    expect(findManyUsers).not.toHaveBeenCalled();
  });

  it('disconnects revoked, deactivated or expired sockets instead of signalling them', async () => {
    const revoked = connected(1);
    const deactivated = connected(2);
    const expired = connected(1);
    (
      expired.data as { notificationIdentity: { expiresAt: number } }
    ).notificationIdentity.expiresAt = Math.floor(Date.now() / 1000) - 1;
    findManySessions.mockResolvedValue([{ id: sessionId(2), userId: 2 }]);
    findManyUsers.mockResolvedValue([
      user(1),
      user(2, 'AGENT', { status: 'INACTIVE' }),
    ]);
    await gateway.publish([1, 2], 'created');
    for (const socket of [revoked, deactivated, expired]) {
      expect(socket.emit).not.toHaveBeenCalled();
      expect(socket.disconnect).toHaveBeenCalledWith(true);
    }
  });

  it('asks every connected user to resync', async () => {
    const one = connected(1);
    const two = connected(2);
    await gateway.publish('all', 'resync');
    for (const socket of [one, two])
      expect(socket.emit).toHaveBeenCalledWith(NOTIFICATIONS_CHANGED_EVENT, {
        kind: 'resync',
      });
  });
});

describe('parseNotificationChange', () => {
  it('accepts recipient ids and a known change kind', () => {
    expect(parseNotificationChange('{"u":[1,2],"k":"created"}')).toEqual({
      userIds: [1, 2],
      kind: 'created',
    });
  });

  it.each([
    undefined,
    '',
    'not json',
    'null',
    '{"u":[1],"k":"deleted"}',
    '{"u":[0],"k":"read"}',
    '{"u":["1"],"k":"read"}',
    '{"u":1,"k":"read"}',
    'x'.repeat(8001),
  ])('rejects %p', (payload) => {
    expect(parseNotificationChange(payload)).toBeNull();
  });
});
