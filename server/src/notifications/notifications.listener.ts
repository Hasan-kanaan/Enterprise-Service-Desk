import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Client } from 'pg';
import { NotificationsGateway } from './notifications.gateway';
import {
  NOTIFICATIONS_CHANNEL,
  parseNotificationChange,
} from './notification-signal';

const MIN_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;

/**
 * Holds one dedicated Postgres connection that LISTENs for committed
 * notification changes and forwards them to this instance's sockets. Every
 * server instance runs its own listener, so delivery works across instances.
 */
@Injectable()
export class NotificationsListener implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsListener.name);
  private client?: Client;
  private retry?: ReturnType<typeof setTimeout>;
  private retryMs = MIN_RETRY_MS;
  private stopped = false;
  private connectedBefore = false;

  constructor(private readonly gateway: NotificationsGateway) {}

  onModuleInit() {
    void this.connect();
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.retry);
    const client = this.client;
    this.client = undefined;
    await client?.end().catch(() => undefined);
  }

  private async connect() {
    if (this.stopped) return;
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    this.client = client;
    client.on('notification', (message) => {
      if (message.channel !== NOTIFICATIONS_CHANNEL) return;
      const change = parseNotificationChange(message.payload);
      if (change) void this.gateway.publish(change.userIds, change.kind);
    });
    client.on('error', () => this.reconnect(client));
    client.on('end', () => this.reconnect(client));
    try {
      await client.connect();
      await client.query(`LISTEN ${NOTIFICATIONS_CHANNEL}`);
      if (this.client !== client) return;
      this.retryMs = MIN_RETRY_MS;
      // Changes committed while disconnected were missed: ask clients to refetch.
      if (this.connectedBefore) void this.gateway.publish('all', 'resync');
      this.connectedBefore = true;
    } catch {
      this.reconnect(client);
    }
  }

  private reconnect(client: Client) {
    if (this.client !== client || this.stopped) return;
    this.client = undefined;
    void client.end().catch(() => undefined);
    this.logger.warn(
      `Notification listener disconnected; retrying in ${this.retryMs} ms`,
    );
    this.retry = setTimeout(() => void this.connect(), this.retryMs);
    this.retry.unref();
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }
}
