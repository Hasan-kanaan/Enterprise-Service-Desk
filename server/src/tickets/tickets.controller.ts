import { ListQuery } from '../common/list-query';
import { UploadedFiles, UseInterceptors } from '@nestjs/common';
import { AttachmentUploads, Upload } from './attachment-storage';
import {
  AttachmentFilesInterceptor,
  AttachmentPayloadInterceptor,
} from './attachment-upload.interceptor';
import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Param,
  Req,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import { UserRole as PrismaUserRole } from '../../generated/prisma/client';
import type { Ticket } from '../../generated/prisma/client';
import { TicketVisibilityService } from './ticket-visibility.service';
import { TicketLinksService } from './links/ticket-links.service';
import { TicketsService } from './tickets.service';
import { AssignTicketDto } from './dto/assign-ticket.dto';
import { UpdateTicketStatusDto } from './dto/update-ticket-status.dto';
import { CreateSubtaskDto } from './dto/create-subtask.dto';
import { UpdateSubtaskDto } from './dto/update-subtask.dto';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { UpdateTicketDto } from './dto/update-ticket.dto';
import { ListTicketsDto, ListSubtasksDto } from './dto/list-tickets.dto';
import { ReopenTicketDto } from './dto/reopen-ticket.dto';
import { DeclineTicketDto } from './dto/decline-ticket.dto';
import { TakeTicketDto } from './dto/take-ticket.dto';
import { mapTicketMutation } from './ticket-response.mapper';

type AuthenticatedRequest = {
  user: {
    sub: number;
    role: UserRole;
    sessionVersion?: number;
  };
};

@Controller('tickets')
@UseGuards(AuthGuard, RolesGuard)
@Roles(
  UserRole.MANAGER,
  UserRole.AGENT,
  UserRole.EMPLOYEE,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
)
export class TicketsController {
  constructor(
    private readonly ticketVisibilityService: TicketVisibilityService,
    private readonly ticketsService: TicketsService,
    private readonly uploads: AttachmentUploads,
    private readonly ticketLinks: TicketLinksService,
  ) {}

  @Get()
  list(
    @Req() request: AuthenticatedRequest,
    @Query() query: ListTicketsDto = {},
  ) {
    return this.ticketVisibilityService.listVisible(
      {
        id: request.user.sub,
        role: request.user.role,
      },
      query,
    );
  }

  @Get('summary')
  summary(
    @Req() request: AuthenticatedRequest,
    @Query() query: ListTicketsDto,
  ) {
    return this.ticketVisibilityService.summary(
      this.authenticatedUser(request),
      query.queue,
    );
  }

  @Get('subtasks')
  listSubtasks(
    @Req() request: AuthenticatedRequest,
    @Query() query: ListSubtasksDto = {},
  ) {
    return this.ticketVisibilityService.listVisibleSubtasks(
      this.authenticatedUser(request),
      undefined,
      query.currentWork === 'true',
      query,
    );
  }

  @Get('subtasks/:subtaskId')
  findSubtask(
    @Param('subtaskId', ParseIdPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketVisibilityService.findVisibleSubtaskById(
      id,
      this.authenticatedUser(request),
    );
  }

  @Get(':ticketId/subtasks')
  listTicketSubtasks(
    @Query() query: ListSubtasksDto,
    @Param('ticketId', ParseIdPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketVisibilityService.listVisibleSubtasks(
      this.authenticatedUser(request),
      id,
      query.currentWork === 'true',
      query,
    );
  }

  @Get(':ticketId')
  findById(
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketVisibilityService.findVisibleById(ticketId, {
      id: request.user.sub,
      role: request.user.role,
    });
  }

  @Post()
  @UseInterceptors(AttachmentFilesInterceptor, AttachmentPayloadInterceptor)
  create(
    @Body() dto: CreateTicketDto,
    @Req() request: AuthenticatedRequest,
    @UploadedFiles() files: Upload[] = [],
  ) {
    return this.uploads.run(files, (batch) =>
      this.ticketsService
        .create(this.authenticatedUser(request), dto, batch)
        .then((ticket) => this.present(request, ticket)),
    );
  }

  @Patch(':ticketId')
  update(
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Body() dto: UpdateTicketDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .update(ticketId, this.authenticatedUser(request), dto)
      .then((ticket) => this.present(request, ticket));
  }

  @Post(':ticketId/take')
  take(
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Body() dto: TakeTicketDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .take(ticketId, this.authenticatedUser(request), dto)
      .then((ticket) => this.present(request, ticket));
  }

  @Patch(':ticketId/assignment')
  assign(
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Body() dto: AssignTicketDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .assign(ticketId, this.authenticatedUser(request), dto)
      .then((ticket) => this.present(request, ticket));
  }

  @Patch(':ticketId/status')
  async updateStatus(
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Body() dto: UpdateTicketStatusDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = this.authenticatedUser(request);
    const ticket = this.present(
      request,
      await this.ticketsService.updateStatus(
        ticketId,
        user,
        dto.status,
        dto.resolutionSummary,
        dto.expectedUpdatedAt,
        dto.expectedStatus,
        {
          message: dto.message,
          messageId: dto.replyMessageId,
          openSubtasksConfirmed: dto.openSubtasksConfirmed,
        },
      ),
    );
    if (dto.status !== 'RESOLVED' || !dto.resolveLinked) return ticket;
    // The incident is resolved; its affected tickets follow, one by one.
    return {
      ...ticket,
      linkedResolution: await this.ticketLinks.resolveAffected(
        user,
        ticketId,
        dto.resolutionSummary!.trim(),
      ),
    };
  }

  @Get(':ticketId/changes')
  changes(
    @Param('ticketId', ParseIdPipe) id: number,
    @Req() request: AuthenticatedRequest,
    @Query() query: ListQuery = {},
  ) {
    return this.ticketVisibilityService.changes(
      id,
      this.authenticatedUser(request),
      query,
    );
  }

  @Get(':ticketId/events')
  events(
    @Param('ticketId', ParseIdPipe) id: number,
    @Req() request: AuthenticatedRequest,
    @Query() query: ListQuery = {},
  ) {
    return this.ticketVisibilityService.events(
      id,
      this.authenticatedUser(request),
      query,
    );
  }

  @Get(':ticketId/history')
  history(
    @Param('ticketId', ParseIdPipe) id: number,
    @Req() request: AuthenticatedRequest,
    @Query() query: ListQuery = {},
  ) {
    return this.ticketVisibilityService.history(
      id,
      this.authenticatedUser(request),
      query,
    );
  }

  @Get(':ticketId/history/:cycleId/subtasks')
  cycleSubtasks(
    @Param('ticketId', ParseIdPipe) id: number,
    @Param('cycleId', ParseIdPipe) cycleId: number,
    @Req() request: AuthenticatedRequest,
    @Query() query: ListQuery = {},
  ) {
    return this.ticketVisibilityService.cycleSubtasks(
      id,
      cycleId,
      this.authenticatedUser(request),
      query,
    );
  }

  @Post(':ticketId/cancel')
  cancel(
    @Param('ticketId', ParseIdPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .cancel(id, this.authenticatedUser(request))
      .then((ticket) => this.present(request, ticket));
  }

  @Post(':ticketId/decline')
  decline(
    @Param('ticketId', ParseIdPipe) id: number,
    @Body() dto: DeclineTicketDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .decline(id, this.authenticatedUser(request), dto)
      .then((ticket) => this.present(request, ticket));
  }

  @Post(':ticketId/reopen')
  reopen(
    @Param('ticketId', ParseIdPipe) id: number,
    @Body() dto: ReopenTicketDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .reopen(id, this.authenticatedUser(request), dto)
      .then((ticket) => this.present(request, ticket));
  }

  @Post(':ticketId/subtasks')
  createSubtask(
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Body() dto: CreateSubtaskDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService.createSubtask(
      ticketId,
      this.authenticatedUser(request),
      dto,
    );
  }

  @Patch('subtasks/:subtaskId')
  updateSubtask(
    @Param('subtaskId', ParseIdPipe) subtaskId: number,
    @Body() dto: UpdateSubtaskDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService.updateSubtask(
      subtaskId,
      this.authenticatedUser(request),
      dto,
    );
  }

  @Post('subtasks/:subtaskId/take')
  takeSubtask(
    @Param('subtaskId', ParseIdPipe) subtaskId: number,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService.takeSubtask(
      subtaskId,
      this.authenticatedUser(request),
    );
  }

  private present(request: AuthenticatedRequest, ticket: Ticket) {
    return mapTicketMutation(request.user.role, ticket);
  }

  private authenticatedUser(request: AuthenticatedRequest) {
    return {
      id: request.user.sub,
      role: request.user.role as PrismaUserRole,
      sessionVersion: request.user.sessionVersion,
    };
  }
}
