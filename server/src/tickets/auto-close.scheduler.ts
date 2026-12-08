import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { AutoCloseService } from './auto-close.service';
import { trackWorkerRun } from '../observability/worker-runs';

export const AUTO_CLOSE_SWEEP_INTERVAL_MS = 10 * 60 * 1000;

@Injectable()
export class AutoCloseScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutoCloseScheduler.name);
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;

  constructor(private readonly autoClose: AutoCloseService) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.trigger();
    }, AUTO_CLOSE_SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  trigger() {
    if (this.running) return this.running;
    const now = new Date();
    this.running = trackWorkerRun('autoClose', () =>
      this.autoClose.runSweep(now),
    )
      .then(({ closed }) => {
        if (closed) this.logger.log(`Automatically closed ${closed} tickets`);
      })
      .catch((error: unknown) => {
        this.logger.error('Auto-close sweep failed', error);
      })
      .then(() =>
        trackWorkerRun('autoClose', () => this.autoClose.runWaitingSweep(now)),
      )
      .then(({ closed }) => {
        if (closed)
          this.logger.log(`Closed ${closed} tickets with no requester reply`);
      })
      .catch((error: unknown) => {
        this.logger.error('Auto-close sweep failed', error);
      })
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
