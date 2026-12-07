import {
  Body,
  Controller,
  Get,
  HttpCode,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../../auth/auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UserRole } from '../../users/user-role.enum';
import type { UserRole as PrismaRole } from '../../../generated/prisma/client';
import { BulkTicketActionDto } from './bulk-ticket-action.dto';
import { BulkTicketActionsService } from './bulk-ticket-actions.service';

type Request = { user: { sub: number; role: PrismaRole } };

@Controller('tickets/bulk')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.AGENT, UserRole.MANAGER)
export class BulkTicketActionsController {
  constructor(private readonly bulk: BulkTicketActionsService) {}

  @Get('teams')
  teams(@Req() req: Request) {
    return this.bulk.teams({ id: req.user.sub, role: req.user.role });
  }

  @Get('people')
  people(
    @Req() req: Request,
    @Query('teamId', ParseIntPipe) teamId: number,
    @Query('search') search?: string,
  ) {
    return this.bulk.people(
      { id: req.user.sub, role: req.user.role },
      teamId,
      typeof search === 'string' ? search.slice(0, 120) : '',
    );
  }

  @Post()
  @HttpCode(200)
  apply(@Req() req: Request, @Body() dto: BulkTicketActionDto) {
    return this.bulk.apply({ id: req.user.sub, role: req.user.role }, dto);
  }
}
