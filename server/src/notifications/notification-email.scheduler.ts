import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  NOTIFICATION_EMAIL_BATCH_SIZE,
  NOTIFICATION_EMAIL_SWEEP_INTERVAL_MS,
} from './notification-email.config';

const MAX_BATCHES_PER_SWEEP = 8;
import { NotificationEmailService } from './notification-email.service';

@Injectable()
export class NotificationEmailScheduler
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationEmailScheduler.name);
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;

  constructor(private readonly emails: NotificationEmailService) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.trigger();
    }, NOTIFICATION_EMAIL_SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  trigger() {
    if (this.running) return this.running;
    this.running = this.sweep()
      .then((sent) => {
        if (sent) this.logger.log(`Sent ${sent} notification emails`);
      })
      .catch((error: unknown) => {
        this.logger.error('Notification email sweep failed', error);
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async sweep() {
    let sent = 0;
    for (let batch = 0; batch < MAX_BATCHES_PER_SWEEP; batch++) {
      const totals = await this.emails.runBatch(new Date());
      sent += totals.sent;
      const handled =
        totals.sent + totals.skipped + totals.retry + totals.failed;
      if (handled < NOTIFICATION_EMAIL_BATCH_SIZE) break;
    }
    return sent;
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }
}
