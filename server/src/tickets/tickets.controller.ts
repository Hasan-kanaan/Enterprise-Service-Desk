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
  ParseIntPipe,
  Req,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import { UserRole as PrismaUserRole } from '../../generated/prisma/client';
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
import { UpdateTicketManagerDto } from './dto/update-ticket-manager.dto';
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
    @Param('subtaskId', ParseIntPipe) id: number,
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
    @Param('ticketId', ParseIntPipe) id: number,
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
    @Param('ticketId', ParseIntPipe) ticketId: number,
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
        .then(mapTicketMutation),
    );
  }

  @Patch(':ticketId')
  update(
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() dto: UpdateTicketDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .update(ticketId, this.authenticatedUser(request), dto)
      .then(mapTicketMutation);
  }

  @Patch(':ticketId/manager')
  assignManager(
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() dto: UpdateTicketManagerDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .assignManager(ticketId, this.authenticatedUser(request), dto)
      .then(mapTicketMutation);
  }

  @Patch(':ticketId/assignment')
  assign(
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() dto: AssignTicketDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .assign(ticketId, this.authenticatedUser(request), dto)
      .then(mapTicketMutation);
  }

  @Patch(':ticketId/status')
  async updateStatus(
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() dto: UpdateTicketStatusDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = this.authenticatedUser(request);
    const ticket = mapTicketMutation(
      await this.ticketsService.updateStatus(
        ticketId,
        user,
        dto.status,
        dto.resolutionSummary,
        dto.expectedUpdatedAt,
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

  @Get(':ticketId/history')
  history(
    @Param('ticketId', ParseIntPipe) id: number,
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
    @Param('ticketId', ParseIntPipe) id: number,
    @Param('cycleId', ParseIntPipe) cycleId: number,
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
    @Param('ticketId', ParseIntPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .cancel(id, this.authenticatedUser(request))
      .then(mapTicketMutation);
  }

  @Post(':ticketId/decline')
  decline(
    @Param('ticketId', ParseIntPipe) id: number,
    @Body() dto: DeclineTicketDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .decline(id, this.authenticatedUser(request), dto)
      .then(mapTicketMutation);
  }

  @Post(':ticketId/reopen')
  reopen(
    @Param('ticketId', ParseIntPipe) id: number,
    @Body() dto: ReopenTicketDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService
      .reopen(id, this.authenticatedUser(request), dto)
      .then(mapTicketMutation);
  }

  @Post(':ticketId/subtasks')
  createSubtask(
    @Param('ticketId', ParseIntPipe) ticketId: number,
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
    @Param('subtaskId', ParseIntPipe) subtaskId: number,
    @Body() dto: UpdateSubtaskDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketsService.updateSubtask(
      subtaskId,
      this.authenticatedUser(request),
      dto,
    );
  }

  private authenticatedUser(request: AuthenticatedRequest) {
    return {
      id: request.user.sub,
      role: request.user.role as PrismaUserRole,
      sessionVersion: request.user.sessionVersion,
    };
  }
}
