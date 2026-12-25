import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import { UserRole as PrismaUserRole } from '../../generated/prisma/client';
import { RateTicketDto } from './dto/rate-ticket.dto';
import { TicketRatingService } from './ticket-rating.service';

type AuthenticatedRequest = {
  user: { sub: number; role: UserRole; sessionVersion?: number };
};

@Controller('tickets/:ticketId/rating')
@UseGuards(AuthGuard, RolesGuard)
@Roles(
  UserRole.MANAGER,
  UserRole.AGENT,
  UserRole.EMPLOYEE,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
)
export class TicketRatingController {
  constructor(private readonly ratings: TicketRatingService) {}

  @Get()
  get(
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ratings.get(ticketId, this.user(request));
  }

  @Put()
  rate(
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Body() dto: RateTicketDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ratings.rate(ticketId, this.user(request), dto);
  }

  private user(request: AuthenticatedRequest) {
    return {
      id: request.user.sub,
      role: request.user.role as PrismaUserRole,
      sessionVersion: request.user.sessionVersion,
    };
  }
}
