import { FeatureGuard, RequireFeature } from '../settings/feature.guard';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { UserRole } from '../users/user-role.enum';
import { TicketAuthorizationUser } from '../tickets/ticket-authorization.types';
import { AiFeedbackDto } from './ai-feedback';
import { TicketKnowledgeSuggestionsService } from './ticket-knowledge-suggestions.service';

type AuthenticatedUserRequest = {
  user: {
    sub: number;
    role: TicketAuthorizationUser['role'];
    sessionVersion: number;
  };
};

@Controller('tickets/:ticketId/knowledge-suggestions')
@UseGuards(AuthGuard, RolesGuard, FeatureGuard)
@RequireFeature('aiKnowledgeSuggestions')
@Roles(UserRole.AGENT, UserRole.MANAGER)
export class TicketKnowledgeSuggestionsController {
  constructor(
    private readonly suggestions: TicketKnowledgeSuggestionsService,
  ) {}

  @Get('latest')
  @Header('Cache-Control', 'no-store')
  latest(
    @Param('ticketId', ParseIdPipe) id: number,
    @Req() request: AuthenticatedUserRequest,
  ) {
    return this.suggestions.latest(id, this.actor(request));
  }

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  generate(
    @Param('ticketId', ParseIdPipe) id: number,
    @Req() request: AuthenticatedUserRequest,
  ) {
    return this.suggestions.generate(id, this.actor(request));
  }

  @Put(':suggestionId/feedback')
  rate(
    @Param('ticketId', ParseIdPipe) id: number,
    @Param('suggestionId', ParseIdPipe) suggestionId: number,
    @Body() dto: AiFeedbackDto,
    @Req() request: AuthenticatedUserRequest,
  ) {
    return this.suggestions.rate(id, suggestionId, this.actor(request), dto);
  }

  @Delete(':suggestionId/feedback')
  @HttpCode(204)
  async unrate(
    @Param('ticketId', ParseIdPipe) id: number,
    @Param('suggestionId', ParseIdPipe) suggestionId: number,
    @Req() request: AuthenticatedUserRequest,
  ) {
    await this.suggestions.unrate(id, suggestionId, this.actor(request));
  }

  private actor(request: AuthenticatedUserRequest): TicketAuthorizationUser {
    return {
      id: request.user.sub,
      role: request.user.role,
      sessionVersion: request.user.sessionVersion,
    };
  }
}
