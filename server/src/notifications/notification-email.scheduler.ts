import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { startJob } from '../common/job-timer';
import {
  NOTIFICATION_EMAIL_BATCH_SIZE,
  NOTIFICATION_EMAIL_PURGE_INTERVAL_MS,
  NOTIFICATION_EMAIL_SWEEP_INTERVAL_MS,
} from './notification-email.config';

const MAX_BATCHES_PER_SWEEP = 8;
import { NotificationEmailService } from './notification-email.service';
import { AccountInvitationEmailService } from './account-invitation-email.service';
import { trackWorkerRun } from '../observability/worker-runs';

@Injectable()
export class NotificationEmailScheduler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationEmailScheduler.name);
  private stop?: () => void;
  private running?: Promise<void>;
  private lastPurge = 0;

  constructor(
    private readonly emails: NotificationEmailService,
    private readonly invitations: AccountInvitationEmailService,
  ) {}

  onApplicationBootstrap() {
    this.stop = startJob(
      () => this.trigger(),
      NOTIFICATION_EMAIL_SWEEP_INTERVAL_MS,
    );
  }

  trigger() {
    if (this.running) return this.running;
    this.running = trackWorkerRun('notificationEmails', () => this.sweep())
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
    if (Date.now() - this.lastPurge >= NOTIFICATION_EMAIL_PURGE_INTERVAL_MS) {
      this.lastPurge = Date.now();
      // Cleanup must never hold up delivery.
      await this.emails
        .purgeFinished()
        .then((purged) => {
          if (purged)
            this.logger.log(`Purged ${purged} old notification emails`);
        })
        .catch((error: unknown) => {
          this.logger.error('Notification email purge failed', error);
        });
      await this.invitations.purgeFinished().catch((error: unknown) => {
        this.logger.error('Invitation email purge failed', error);
      });
    }
    let sent = 0;
    for (let batch = 0; batch < MAX_BATCHES_PER_SWEEP; batch++) {
      const totals = await this.emails.runBatch(new Date());
      sent += totals.sent;
      const handled =
        totals.sent + totals.skipped + totals.retry + totals.failed;
      if (handled < NOTIFICATION_EMAIL_BATCH_SIZE) break;
    }
    // Activation emails for imported accounts share this worker.
    for (let batch = 0; batch < MAX_BATCHES_PER_SWEEP; batch++) {
      const totals = await this.invitations.runBatch(new Date());
      sent += totals.sent;
      if (totals.claimed < NOTIFICATION_EMAIL_BATCH_SIZE) break;
    }
    return sent;
  }

  async onModuleDestroy() {
    this.stop?.();
    await this.running;
  }
}
