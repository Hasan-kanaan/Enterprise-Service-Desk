import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { dueTimes } from './sla';

/**
 * Tickets created before response targets existed get due times once, from
 * their creation, first support reply and latest work cycle. Runs shortly
 * after start-up and is idempotent; it skips itself under Jest.
 */
@Injectable()
export class SlaBackfillService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SlaBackfillService.name);
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<number>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setTimeout(() => {
      this.running = this.run().catch((error: unknown) => {
        this.logger.error('Response target backfill failed', error);
        return 0;
      });
    }, 10_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearTimeout(this.timer);
    await this.running;
  }

  async run(batch = 200) {
    let updated = 0;
    for (;;) {
      const tickets = await this.prisma.ticket.findMany({
        // Tickets that went through approval have no due times on purpose
        // until approved (and never, if declined or withdrawn).
        where: { firstResponseDueAt: null, approvals: { none: {} } },
        take: batch,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          priority: true,
          createdAt: true,
          resolvedAt: true,
          requesterId: true,
          workCycles: {
            orderBy: { sequenceNumber: 'desc' },
            take: 1,
            select: { startedAt: true },
          },
        },
      });
      if (!tickets.length) {
        if (updated)
          this.logger.log(`Added response targets to ${updated} tickets`);
        return updated;
      }
      for (const ticket of tickets) {
        const reply = await this.prisma.ticketMessage.findFirst({
          where: { ticketId: ticket.id, authorId: { not: ticket.requesterId } },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        });
        const firstRespondedAt = reply?.createdAt ?? ticket.resolvedAt ?? null;
        const resolutionClockStartedAt =
          ticket.workCycles[0]?.startedAt ?? ticket.createdAt;
        await this.prisma.ticket.updateMany({
          where: { id: ticket.id, firstResponseDueAt: null },
          data: {
            firstRespondedAt,
            ...dueTimes({
              priority: ticket.priority,
              createdAt: ticket.createdAt,
              firstRespondedAt,
              resolutionClockStartedAt,
              slaPausedMinutes: 0,
            }),
          },
        });
        updated++;
      }
    }
  }
}
