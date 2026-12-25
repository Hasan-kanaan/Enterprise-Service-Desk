import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import { UpdateSystemSettingsDto } from './system-settings.dto';
import { SystemSettingsService } from './system-settings.service';

type AuthenticatedRequest = {
  user: { sub: number; role: UserRole; sessionVersion?: number };
};

@Controller('settings')
@UseGuards(AuthGuard, RolesGuard)
export class SystemSettingsController {
  constructor(private readonly settings: SystemSettingsService) {}

  /** Which features are on; any signed-in user, so the UI can disable buttons. */
  @Get('features')
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.AGENT,
    UserRole.MANAGER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  features() {
    return this.settings.features();
  }

  /**
   * Everything, including ticket timings and search limits. Admins read it
   * all but change only the business settings (see TECHNICAL_SETTING_KEYS).
   */
  @Get()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  all() {
    return this.settings.get();
  }

  @Put()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  update(
    @Req() request: AuthenticatedRequest,
    @Body() dto: UpdateSystemSettingsDto,
  ) {
    return this.settings.update(
      {
        id: request.user.sub,
        role: request.user.role,
        sessionVersion: request.user.sessionVersion,
      },
      dto,
    );
  }
}
