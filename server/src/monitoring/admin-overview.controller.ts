import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import { UserRole as PrismaRole } from '../../generated/prisma/client';
import { AdminOverviewService } from './admin-overview.service';

type Request = { user: { sub: number; role: PrismaRole } };

/** The administration home page: what needs attention right now. */
@Controller('admin/overview')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AdminOverviewController {
  constructor(private readonly overview: AdminOverviewService) {}

  @Get()
  get(@Req() req: Request) {
    return this.overview.overview({ id: req.user.sub, role: req.user.role });
  }
}
