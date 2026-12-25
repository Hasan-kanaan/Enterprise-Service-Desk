import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { IsId } from '../common/input/ids';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import { UserRole as PrismaRole } from '../../generated/prisma/client';
import { TicketWatchersService } from './ticket-watchers.service';

class AddWatcherDto {
  @IsId()
  userId!: number;
}
class WatcherSearchDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
type Request = {
  user: { sub: number; role: PrismaRole; sessionVersion: number };
};
const actor = (req: Request) => ({
  id: req.user.sub,
  role: req.user.role,
  sessionVersion: req.user.sessionVersion,
});

@Controller('tickets/:ticketId/watchers')
@UseGuards(AuthGuard, RolesGuard)
@Roles(
  UserRole.EMPLOYEE,
  UserRole.AGENT,
  UserRole.MANAGER,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
)
export class TicketWatchersController {
  constructor(private readonly watchers: TicketWatchersService) {}

  @Get('candidates')
  candidates(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Query() query: WatcherSearchDto,
  ) {
    return this.watchers.candidates(ticketId, actor(req), query.search ?? '');
  }

  @Get('line-managers')
  requesterLineManagers(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
  ) {
    return this.watchers.requesterLineManagers(ticketId, actor(req));
  }

  @Post()
  add(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Body() dto: AddWatcherDto,
  ) {
    return this.watchers.add(ticketId, dto.userId, actor(req));
  }

  @Delete(':userId')
  remove(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Param('userId', ParseIdPipe) userId: number,
  ) {
    return this.watchers.remove(ticketId, userId, actor(req));
  }
}
