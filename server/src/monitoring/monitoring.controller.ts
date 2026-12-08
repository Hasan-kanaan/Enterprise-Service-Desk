import { Controller, Get, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import { SystemHealthService } from './system-health.service';

/** For load balancers and orchestrators: no sign-in, no details. */
@Controller('health')
export class HealthController {
  constructor(private readonly health: SystemHealthService) {}

  /** The process is up and answering. */
  @Get('live')
  live() {
    return {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
    };
  }

  /** Ready for traffic: 503 until the database answers. */
  @Get('ready')
  async ready(@Res({ passthrough: true }) response: Response) {
    const result = await this.health.readiness();
    if (result.status !== 'ready') response.status(503);
    return result;
  }
}

@Controller('system-health')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
export class SystemHealthController {
  constructor(private readonly health: SystemHealthService) {}

  @Get()
  report() {
    return this.health.report();
  }
}
