import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { startJob } from '../common/job-timer';
import { AutoCloseService } from './auto-close.service';
import { trackWorkerRun } from '../observability/worker-runs';

export const AUTO_CLOSE_SWEEP_INTERVAL_MS = 10 * 60 * 1000;

@Injectable()
export class AutoCloseScheduler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(AutoCloseScheduler.name);
  private stop?: () => void;
  private running?: Promise<void>;

  constructor(private readonly autoClose: AutoCloseService) {}

  onApplicationBootstrap() {
    this.stop = startJob(() => this.trigger(), AUTO_CLOSE_SWEEP_INTERVAL_MS);
  }

  trigger() {
    if (this.running) return this.running;
    this.running = trackWorkerRun('autoClose', () => this.sweep(new Date()))
      .catch((error: unknown) => {
        this.logger.error('Auto-close sweep failed', error);
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async sweep(now: Date) {
    const failures: unknown[] = [];
    const attempt = async (
      run: () => Promise<{ closed: number }>,
      message: (closed: number) => string,
    ) => {
      try {
        const { closed } = await run();
        if (closed) this.logger.log(message(closed));
      } catch (error) {
        failures.push(error);
      }
    };
    await attempt(
      () => this.autoClose.runSweep(now),
      (closed) => `Automatically closed ${closed} tickets`,
    );
    await attempt(
      () => this.autoClose.runWaitingSweep(now),
      (closed) => `Closed ${closed} tickets with no requester reply`,
    );
    if (failures.length) throw failures[0];
  }

  async onModuleDestroy() {
    this.stop?.();
    await this.running;
  }
}
