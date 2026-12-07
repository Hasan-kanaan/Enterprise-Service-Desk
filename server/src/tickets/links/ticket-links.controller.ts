import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../../auth/auth.guard';
import type { UserRole } from '../../../generated/prisma/client';
import { CreateTicketLinkDto } from './ticket-links.dto';
import { TicketLinksService } from './ticket-links.service';

type Request = { user: { sub: number; role: UserRole } };
const actor = (req: Request) => ({ id: req.user.sub, role: req.user.role });

@Controller('tickets/:ticketId/links')
@UseGuards(AuthGuard)
export class TicketLinksController {
  constructor(private readonly links: TicketLinksService) {}

  /** Staff see every link; requesters and followers only a duplicate's main ticket. */
  @Get()
  list(@Req() req: Request, @Param('ticketId', ParseIntPipe) ticketId: number) {
    return this.links.list(actor(req), ticketId);
  }

  @Post()
  create(
    @Req() req: Request,
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() dto: CreateTicketLinkDto,
  ) {
    return this.links.create(actor(req), ticketId, dto.kind, dto.otherTicketId);
  }

  @Delete(':linkId')
  remove(
    @Req() req: Request,
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Param('linkId', ParseIntPipe) linkId: number,
  ) {
    return this.links.remove(actor(req), ticketId, linkId);
  }
}
