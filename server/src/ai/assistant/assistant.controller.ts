import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../../auth/auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { UserRole } from '../../users/user-role.enum';
import { FeatureGuard, RequireFeature } from '../../settings/feature.guard';
import { TicketAuthorizationUser } from '../../tickets/ticket-authorization.types';
import { AiFeedbackDto } from '../ai-feedback';
import { AssistantFeedbackService } from './assistant-feedback.service';
import { AssistantService } from './assistant.service';
import {
  ConfirmDraftDto,
  SendAssistantMessageDto,
  SendReplyDto,
} from './assistant.dto';

type AssistantRequest = {
  user: {
    sub: number;
    role: TicketAuthorizationUser['role'];
    sessionVersion: number;
  };
};

const actor = (request: AssistantRequest): TicketAuthorizationUser => ({
  id: request.user.sub,
  role: request.user.role,
  sessionVersion: request.user.sessionVersion,
});

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: 404 });

@Controller('assistant')
@UseGuards(AuthGuard, RolesGuard, FeatureGuard)
@Roles(
  UserRole.EMPLOYEE,
  UserRole.AGENT,
  UserRole.MANAGER,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
)
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly feedback: AssistantFeedbackService,
  ) {}

  @Get('conversations')
  @Header('Cache-Control', 'no-store')
  list(@Req() request: AssistantRequest) {
    return this.assistant.list(actor(request));
  }

  @Post('conversations')
  @RequireFeature('aiAgent')
  create(@Req() request: AssistantRequest) {
    return this.assistant.create(actor(request));
  }

  @Get('conversations/:id')
  @Header('Cache-Control', 'no-store')
  get(@Param('id', uuid) id: string, @Req() request: AssistantRequest) {
    return this.assistant.get(actor(request), id);
  }

  @Delete('conversations/:id')
  @HttpCode(204)
  async remove(
    @Param('id', uuid) id: string,
    @Req() request: AssistantRequest,
  ) {
    await this.assistant.remove(actor(request), id);
  }

  @Post('conversations/:id/messages')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequireFeature('aiAgent')
  async send(
    @Param('id', uuid) id: string,
    @Body() dto: SendAssistantMessageDto,
    @Req() request: AssistantRequest,
  ) {
    const chat = await this.assistant.send(actor(request), id, dto);
    await this.feedback.recordUnanswered(id);
    return chat;
  }

  @Put('messages/:id/feedback')
  rate(
    @Param('id', uuid) id: string,
    @Body() dto: AiFeedbackDto,
    @Req() request: AssistantRequest,
  ) {
    return this.feedback.rate(actor(request), id, dto);
  }

  @Delete('messages/:id/feedback')
  @HttpCode(204)
  async unrate(
    @Param('id', uuid) id: string,
    @Req() request: AssistantRequest,
  ) {
    await this.feedback.unrate(actor(request), id);
  }

  @Post('drafts/:id/confirm')
  @HttpCode(200)
  confirm(
    @Param('id', uuid) id: string,
    @Body() dto: ConfirmDraftDto,
    @Req() request: AssistantRequest,
  ) {
    return this.assistant.confirm(actor(request), id, dto);
  }

  @Post('drafts/:id/send')
  @HttpCode(200)
  sendReply(
    @Param('id', uuid) id: string,
    @Body() dto: SendReplyDto,
    @Req() request: AssistantRequest,
  ) {
    return this.assistant.sendReply(actor(request), id, dto);
  }

  @Post('drafts/:id/discard')
  @HttpCode(204)
  async discard(
    @Param('id', uuid) id: string,
    @Req() request: AssistantRequest,
  ) {
    await this.assistant.discard(actor(request), id);
  }
}
