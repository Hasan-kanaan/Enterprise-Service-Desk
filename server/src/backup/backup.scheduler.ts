import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { startJob } from '../common/job-timer';
import { BackupService } from './backup.service';

export const BACKUP_CHECK_INTERVAL_MS = 60 * 1000;

/** Checks every minute whether today's backup is due. */
@Injectable()
export class BackupScheduler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger('DatabaseBackup');
  private stop?: () => void;
  private running?: Promise<unknown>;

  constructor(private readonly backups: BackupService) {}

  onApplicationBootstrap() {
    if (process.env.BACKUP_SCHEDULER === 'off') return;
    this.stop = startJob(() => this.tick(), BACKUP_CHECK_INTERVAL_MS);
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
    this.stop?.();
    await this.running;
  }
}
