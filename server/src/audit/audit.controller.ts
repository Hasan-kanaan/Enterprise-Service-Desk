import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import type { UserRole as PrismaRole } from '../../generated/prisma/client';
import { ListAuditEventsDto } from './audit.dto';
import { AuditService } from './audit.service';

@Controller('audit-events')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(
    @Req() req: { user: { role: PrismaRole } },
    @Query() query: ListAuditEventsDto,
  ) {
    return this.audit.list(req.user, query);
  }
}
