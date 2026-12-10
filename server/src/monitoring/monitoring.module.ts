import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { BackupModule } from '../backup/backup.module';
import { AuthGuard } from '../auth/auth.guard';
import { jwtConstants } from '../auth/auth.constants';
import {
  HealthController,
  SystemHealthController,
} from './monitoring.controller';
import { AdminOverviewController } from './admin-overview.controller';
import { AdminOverviewService } from './admin-overview.service';
import { SystemHealthService } from './system-health.service';
import { WorkerHeartbeatService } from './worker-heartbeat.service';

@Module({
  imports: [JwtModule.register({ secret: jwtConstants.secret }), BackupModule],
  controllers: [
    HealthController,
    SystemHealthController,
    AdminOverviewController,
  ],
  providers: [
    AuthGuard,
    SystemHealthService,
    WorkerHeartbeatService,
    AdminOverviewService,
  ],
})
export class MonitoringModule {}
