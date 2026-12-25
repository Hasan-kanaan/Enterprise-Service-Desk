import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayInit,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { DefaultEventsMap, Namespace, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { securityConfig } from '../security/security.config';
import {
  authenticateSocketToken,
  isSocketAuthFailure,
  socketIdentityValidator,
  type SocketIdentity,
} from '../security/socket-identity';
import type { NotificationChangeKind } from './notification-signal';

export const NOTIFICATIONS_NAMESPACE = '/notifications';
export const NOTIFICATIONS_CHANGED_EVENT = 'notifications:changed';
export type NotificationsChangedPayload = {
  kind: NotificationChangeKind | 'resync';
};

type SocketData = { notificationIdentity?: SocketIdentity };
type NotificationSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  SocketData
>;
type NotificationNamespace = Namespace<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  SocketData
>;

@WebSocketGateway({
  namespace: NOTIFICATIONS_NAMESPACE,
  cors: { origin: securityConfig().origins, credentials: true },
})
export class NotificationsGateway
  implements OnGatewayInit, OnGatewayConnection
{
  private readonly logger = new Logger(NotificationsGateway.name);
  private namespace?: NotificationNamespace;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  afterInit(namespace: NotificationNamespace) {
    this.namespace = namespace;
    namespace.use((socket, next) => {
      void this.authenticate(socket, next);
    });
  }

  handleConnection(socket: NotificationSocket) {
    if (!socket.data.notificationIdentity) socket.disconnect(true);
  }

  /** Tells the listed users' open tabs to refetch; carries no content. */
  async publish(
    userIds: number[] | 'all',
    kind: NotificationsChangedPayload['kind'],
  ) {
    const wanted = userIds === 'all' ? null : new Set(userIds);
    const targets = [...(this.namespace?.sockets.values() ?? [])].flatMap(
      (socket) => {
        const identity = socket.data.notificationIdentity;
        if (!identity) return [];
        if (wanted && !wanted.has(identity.userId)) return [];
        return [{ socket, identity }];
      },
    );
    if (!targets.length) return;
    try {
      const valid = await socketIdentityValidator(
        this.prisma,
        targets.map(({ identity }) => identity),
      );
      const payload: NotificationsChangedPayload = { kind };
      for (const { socket, identity } of targets) {
        if (valid(identity)) socket.emit(NOTIFICATIONS_CHANGED_EVENT, payload);
        else socket.disconnect(true);
      }
    } catch {
      this.logger.error('Notification change delivery failed');
    }
  }

  private async authenticate(
    socket: NotificationSocket,
    next: (error?: Error) => void,
  ) {
    try {
      socket.data.notificationIdentity = await authenticateSocketToken(
        this.jwt,
        this.prisma,
        socket.handshake.auth?.token,
      );
      next();
    } catch (error) {
      if (isSocketAuthFailure(error)) {
        next(new Error('Unauthorized'));
        return;
      }
      this.logger.error('Notification socket authentication failed');
      next(new Error('Authentication unavailable'));
    }
  }
}
