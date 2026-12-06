import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { TICKET_REMINDER_SWEEP_INTERVAL_MS } from './ticket-reminders.config';
import { TicketRemindersService } from './ticket-reminders.service';

@Injectable()
export class TicketRemindersScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TicketRemindersScheduler.name);
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;

  constructor(private readonly reminders: TicketRemindersService) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.trigger();
    }, TICKET_REMINDER_SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  trigger() {
    if (this.running) return this.running;
    this.running = this.reminders
      .runSweep(new Date())
      .then(({ warnings, reminders }) => {
        if (warnings || reminders)
          this.logger.log(
            `Sent ${warnings} auto-close warnings and ${reminders} waiting reminders`,
          );
      })
      .catch((error: unknown) => {
        this.logger.error('Ticket reminder sweep failed', error);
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
