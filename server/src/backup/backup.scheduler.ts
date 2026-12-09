import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { BackupService } from './backup.service';

export const BACKUP_CHECK_INTERVAL_MS = 60 * 1000;

/** Checks every minute whether today's backup is due. */
@Injectable()
export class BackupScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('DatabaseBackup');
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<unknown>;

  constructor(private readonly backups: BackupService) {}

  onModuleInit() {
    if (process.env.BACKUP_SCHEDULER === 'off') return;
    this.timer = setInterval(() => void this.tick(), BACKUP_CHECK_INTERVAL_MS);
    this.timer.unref();
  }

  tick() {
    if (this.running) return this.running;
    this.running = this.backups
      .runScheduled()
      .catch((error: unknown) =>
        this.logger.error({ msg: 'Backup schedule check failed', error }),
      )
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }
}
