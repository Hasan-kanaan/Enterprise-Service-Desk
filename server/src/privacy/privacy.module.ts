import {
  Injectable,
  Logger,
  Module,
  OnModuleDestroy,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { startJob } from '../common/job-timer';
import { JwtModule } from '@nestjs/jwt';
import { jwtConstants } from '../auth/auth.constants';
import { AuthModule } from '../auth/auth.module';
import { TicketsAuthorizationModule } from '../tickets/tickets-authorization.module';
import { DataExportService } from './exports/data-export.service';
import {
  PrivacyController,
  PublicPrivacyController,
} from './privacy.controller';
import { PrivacyService } from './privacy.service';
import { RetentionService } from './retention.service';

export const RETENTION_CHECK_INTERVAL_MS = 5 * 60 * 1000;

/** Checks every few minutes whether today's retention run is due. */
@Injectable()
export class RetentionScheduler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger('Retention');
  private stop?: () => void;
  private running?: Promise<unknown>;

  constructor(private readonly retention: RetentionService) {}

  onApplicationBootstrap() {
    if (process.env.RETENTION_SCHEDULER === 'off') return;
    this.stop = startJob(() => this.tick(), RETENTION_CHECK_INTERVAL_MS);
  }

  tick() {
    if (this.running) return this.running;
    this.running = this.retention
      .runScheduled()
      .catch((error: unknown) =>
        this.logger.error({ msg: 'Retention run failed', error }),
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

@Module({
  imports: [
    AuthModule,
    TicketsAuthorizationModule,
    JwtModule.register({ secret: jwtConstants.secret }),
  ],
  controllers: [PublicPrivacyController, PrivacyController],
  providers: [
    PrivacyService,
    RetentionService,
    RetentionScheduler,
    DataExportService,
  ],
  exports: [RetentionService],
})
export class PrivacyModule {}
