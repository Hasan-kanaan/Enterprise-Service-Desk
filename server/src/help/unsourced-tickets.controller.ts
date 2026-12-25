import {
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ParseIdPipe } from '../common/input/ids';
import { UserRole } from '../users/user-role.enum';
import { ListMissingArticlesQuery } from './missing-articles.dto';
import { UnsourcedTicketsService } from './unsourced-tickets.service';

@Controller('help/unsourced-tickets')
@UseGuards(AuthGuard, RolesGuard)
export class UnsourcedTicketsController {
  constructor(private readonly tickets: UnsourcedTicketsService) {}

  @Get()
  @Roles(UserRole.AGENT, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  @Header('Cache-Control', 'no-store')
  list(@Query() query: ListMissingArticlesQuery) {
    return this.tickets.list(query);
  }

  @Post(':ticketId/dismiss')
  @HttpCode(204)
  @Roles(UserRole.MANAGER, UserRole.SUPER_ADMIN)
  async dismiss(@Param('ticketId', ParseIdPipe) ticketId: number) {
    await this.tickets.setDismissed(ticketId, true);
  }

  @Post(':ticketId/restore')
  @HttpCode(204)
  @Roles(UserRole.MANAGER, UserRole.SUPER_ADMIN)
  async restore(@Param('ticketId', ParseIdPipe) ticketId: number) {
    await this.tickets.setDismissed(ticketId, false);
  }
}
