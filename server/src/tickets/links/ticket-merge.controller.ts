import {
  Body,
  Controller,
  Delete,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../../common/input/ids';
import { AuthGuard } from '../../auth/auth.guard';
import type { UserRole } from '../../../generated/prisma/client';
import { mapTicketMutation } from '../ticket-response.mapper';
import { MergeTicketDto } from './ticket-merge.dto';
import { TicketMergeService } from './ticket-merge.service';

type Request = {
  user: { sub: number; role: UserRole; sessionVersion?: number };
};
const actor = ({ user }: Request) => ({
  id: user.sub,
  role: user.role,
  sessionVersion: user.sessionVersion,
});

@Controller('tickets/:ticketId/merge')
@UseGuards(AuthGuard)
export class TicketMergeController {
  constructor(private readonly merging: TicketMergeService) {}

  @Post()
  async merge(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Body() dto: MergeTicketDto,
  ) {
    return mapTicketMutation(
      req.user.role,
      await this.merging.merge(actor(req), ticketId, dto),
    );
  }

  @Delete()
  async undo(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
  ) {
    return mapTicketMutation(
      req.user.role,
      await this.merging.undo(actor(req), ticketId),
    );
  }
}
