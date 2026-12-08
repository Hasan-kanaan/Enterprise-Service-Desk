import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  markWorkerRunsDirty,
  workerRunStates,
  type WorkerName,
} from '../observability/worker-runs';

export const HEARTBEAT_FLUSH_MS = 30 * 1000;

/**
 * Saves each worker's latest run to WorkerHeartbeat every 30 seconds, so the
 * health page survives restarts and sees every server process. Timestamps
 * only move forward, whichever process writes last.
 */
@Injectable()
export class WorkerHeartbeatService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkerHeartbeatService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.flush(), HEARTBEAT_FLUSH_MS);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.flush();
  }

  async flush() {
    const states = workerRunStates(true);
    const failed: WorkerName[] = [];
    for (const [name, run] of states) {
      try {
        await this.prisma.$executeRaw`
          INSERT INTO "WorkerHeartbeat" AS current
            ("name", "lastStartedAt", "lastSuccessAt", "lastFailureAt",
             "lastError", "consecutiveFailures", "lastDurationMs", "updatedAt")
          VALUES (${name}, ${run.lastStartedAt}, ${run.lastSuccessAt},
                  ${run.lastFailureAt}, ${run.lastError},
                  ${run.consecutiveFailures}, ${run.lastDurationMs}, now())
          ON CONFLICT ("name") DO UPDATE SET
            "lastStartedAt" = GREATEST(current."lastStartedAt", EXCLUDED."lastStartedAt"),
            "lastSuccessAt" = GREATEST(current."lastSuccessAt", EXCLUDED."lastSuccessAt"),
            "lastFailureAt" = GREATEST(current."lastFailureAt", EXCLUDED."lastFailureAt"),
            "lastError" = CASE
              WHEN EXCLUDED."lastFailureAt" IS NOT NULL
                AND EXCLUDED."lastFailureAt" >= COALESCE(current."lastFailureAt", '-infinity')
              THEN EXCLUDED."lastError" ELSE current."lastError" END,
            "consecutiveFailures" = EXCLUDED."consecutiveFailures",
            "lastDurationMs" = EXCLUDED."lastDurationMs",
            "updatedAt" = now()
        `;
      } catch (error: unknown) {
        failed.push(name);
        this.logger.warn({ msg: 'Could not save worker heartbeat', error });
      }
    }
    markWorkerRunsDirty(failed);
  }
}
