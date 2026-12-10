import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { TICKET_REMINDER_SWEEP_INTERVAL_MS } from './ticket-reminders.config';
import { TicketRemindersService } from './ticket-reminders.service';
import { SlaEscalationService } from './sla-escalation.service';
import { ApprovalRemindersService } from '../approvals/approval-reminders.service';
import { trackWorkerRun } from '../observability/worker-runs';

@Injectable()
export class TicketRemindersScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TicketRemindersScheduler.name);
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;

  constructor(
    private readonly reminders: TicketRemindersService,
    private readonly escalations: SlaEscalationService,
    private readonly approvals: ApprovalRemindersService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.trigger();
    }, TICKET_REMINDER_SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  trigger() {
    if (this.running) return this.running;
    this.running = trackWorkerRun('ticketReminders', async () => {
      const now = new Date();
      return {
        ...(await this.reminders.runSweep(now)),
        ...(await this.escalations.runSweep(now)),
        ...(await this.approvals.runSweep(now)),
      };
    })
      .then(
        ({
          warnings,
          reminders,
          leads,
          managers,
          approvalReminders,
          approvalEscalations,
          questionReminders,
        }) => {
          if (approvalReminders || approvalEscalations || questionReminders)
            this.logger.log(
              `Approvals: ${approvalReminders} reminders, ${approvalEscalations} escalations, ${questionReminders} question reminders`,
            );
          if (warnings || reminders)
            this.logger.log(
              `Sent ${warnings} auto-close warnings and ${reminders} waiting reminders`,
            );
          if (leads || managers)
            this.logger.log(
              `Escalated overdue tickets: ${leads} to team leads, ${managers} to managers`,
            );
        },
      )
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
