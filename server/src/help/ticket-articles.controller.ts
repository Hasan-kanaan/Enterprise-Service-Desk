import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ParseIdPipe } from '../common/input/ids';
import { UserRole } from '../users/user-role.enum';
import { type HelpActor, HelpArticlesService } from './help-articles.service';
import {
  ArticleReasonDto,
  AskForArticleDto,
  ChooseWriterDto,
  ImproveArticleDto,
} from './ticket-articles.dto';
import { TicketArticlesService } from './ticket-articles.service';

type AuthenticatedRequest = {
  user: { sub: number; role: UserRole; sessionVersion?: number };
};
const actor = (request: AuthenticatedRequest): HelpActor => ({
  id: request.user.sub,
  role: request.user.role,
  sessionVersion: request.user.sessionVersion,
});

@Controller('help/article-requests')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.AGENT, UserRole.MANAGER)
export class TicketArticlesController {
  constructor(
    private readonly requests: TicketArticlesService,
    private readonly articles: HelpArticlesService,
  ) {}

  @Get('mine')
  @Header('Cache-Control', 'no-store')
  mine(@Req() request: AuthenticatedRequest) {
    return this.requests.mine(actor(request));
  }

  @Get('tickets/:ticketId')
  @Header('Cache-Control', 'no-store')
  forTicket(
    @Req() request: AuthenticatedRequest,
    @Param('ticketId', ParseIdPipe) ticketId: number,
  ) {
    return this.requests.forTicket(actor(request), ticketId);
  }

  @Get('tickets/:ticketId/people')
  @Header('Cache-Control', 'no-store')
  people(
    @Req() request: AuthenticatedRequest,
    @Param('ticketId', ParseIdPipe) ticketId: number,
  ) {
    return this.requests.people(actor(request), ticketId);
  }

  @Post()
  @Roles(UserRole.MANAGER)
  ask(@Req() request: AuthenticatedRequest, @Body() dto: AskForArticleDto) {
    return this.requests.ask(actor(request), dto);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @Roles(UserRole.MANAGER)
  assign(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: ChooseWriterDto,
  ) {
    return this.requests.assign(actor(request), id, dto.writerId);
  }

  @Post(':id/pass-on')
  @HttpCode(200)
  passOn(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: ChooseWriterDto,
  ) {
    return this.requests.passOn(actor(request), id, dto.writerId);
  }

  @Post(':id/not-useful')
  @HttpCode(200)
  notUseful(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: ArticleReasonDto,
  ) {
    return this.requests.notUseful(actor(request), id, dto.reason);
  }

  @Post('improve')
  @HttpCode(200)
  improve(
    @Req() request: AuthenticatedRequest,
    @Body() dto: ImproveArticleDto,
  ) {
    return this.articles.improve(actor(request), dto);
  }
}
