import { Logger } from '@nestjs/common';
import { Client } from 'pg';

const MIN_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;

/**
 * Holds one dedicated Postgres connection that LISTENs on the given channels
 * and reconnects with backoff. `onResumed` runs after a reconnect, because
 * anything committed while disconnected was missed. Every server instance
 * runs its own listener, so delivery works across instances.
 */
export class PgChannelListener {
  private readonly logger: Logger;
  private client?: Client;
  private retry?: ReturnType<typeof setTimeout>;
  private retryMs = MIN_RETRY_MS;
  private stopped = false;
  private connectedBefore = false;

  constructor(
    private readonly name: string,
    private readonly channels: readonly string[],
    private readonly onMessage: (channel: string, payload?: string) => void,
    private readonly onResumed: () => void = () => undefined,
  ) {
    this.logger = new Logger(name);
  }

  start() {
    void this.connect();
  }

  async stop() {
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
      if (this.channels.includes(message.channel))
        this.onMessage(message.channel, message.payload);
    });
    client.on('error', () => this.reconnect(client));
    client.on('end', () => this.reconnect(client));
    try {
      await client.connect();
      for (const channel of this.channels)
        await client.query(`LISTEN ${channel}`);
      if (this.client !== client) return;
      this.retryMs = MIN_RETRY_MS;
      if (this.connectedBefore) this.onResumed();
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
      `${this.name} disconnected; retrying in ${this.retryMs} ms`,
    );
    this.retry = setTimeout(() => void this.connect(), this.retryMs);
    this.retry.unref();
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }
}
