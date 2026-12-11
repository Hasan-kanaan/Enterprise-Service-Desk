import {
  Injectable,
  Logger,
  Module,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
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
export class RetentionScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Retention');
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<unknown>;

  constructor(private readonly retention: RetentionService) {}

  onModuleInit() {
    if (process.env.RETENTION_SCHEDULER === 'off') return;
    this.timer = setInterval(
      () => void this.tick(),
      RETENTION_CHECK_INTERVAL_MS,
    );
    this.timer.unref();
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
    clearInterval(this.timer);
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
