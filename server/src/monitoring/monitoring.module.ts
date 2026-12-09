import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { BackupModule } from '../backup/backup.module';
import { AuthGuard } from '../auth/auth.guard';
import { jwtConstants } from '../auth/auth.constants';
import {
  HealthController,
  SystemHealthController,
} from './monitoring.controller';
import { SystemHealthService } from './system-health.service';
import { WorkerHeartbeatService } from './worker-heartbeat.service';

@Module({
  imports: [JwtModule.register({ secret: jwtConstants.secret }), BackupModule],
  controllers: [HealthController, SystemHealthController],
  providers: [AuthGuard, SystemHealthService, WorkerHeartbeatService],
})
export class MonitoringModule {}
