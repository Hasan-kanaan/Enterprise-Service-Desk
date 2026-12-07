import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PgChannelListener } from '../common/pg-listener';
import { NotificationsGateway } from './notifications.gateway';
import {
  NOTIFICATIONS_CHANNEL,
  parseNotificationChange,
} from './notification-signal';

/** Forwards committed notification changes to this instance's sockets. */
@Injectable()
export class NotificationsListener implements OnModuleInit, OnModuleDestroy {
  private readonly listener: PgChannelListener;

  constructor(gateway: NotificationsGateway) {
    this.listener = new PgChannelListener(
      'Notification listener',
      [NOTIFICATIONS_CHANNEL],
      (_channel, payload) => {
        const change = parseNotificationChange(payload);
        if (change) void gateway.publish(change.userIds, change.kind);
      },
      // Changes committed while disconnected were missed: ask clients to refetch.
      () => void gateway.publish('all', 'resync'),
    );
  }

  onModuleInit() {
    this.listener.start();
  }

  onModuleDestroy() {
    return this.listener.stop();
  }
}
