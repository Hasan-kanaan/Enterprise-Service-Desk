import { HelpStatsService } from './help-stats.service';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import {
  CreateHelpArticleDto,
  HelpFeedbackDto,
  HelpOpenedDto,
  ListHelpArticlesQuery,
  RequestChangesDto,
  SearchHelpArticlesQuery,
  UpdateHelpArticleDto,
} from './help-articles.dto';
import { HelpSearchService } from './help-search.service';
import { HelpActor, HelpArticlesService } from './help-articles.service';
import { ArticleReasonDto } from './ticket-articles.dto';

type AuthenticatedRequest = {
  user: { sub: number; role: UserRole; sessionVersion?: number };
};
const actor = (request: AuthenticatedRequest): HelpActor => ({
  id: request.user.sub,
  role: request.user.role,
  sessionVersion: request.user.sessionVersion,
});

@Controller('help/articles')
@UseGuards(AuthGuard, RolesGuard)
export class HelpArticlesController {
  constructor(
    private readonly articles: HelpArticlesService,
    private readonly stats: HelpStatsService,
    private readonly search: HelpSearchService,
  ) {}

  @Get()
  list(
    @Req() request: AuthenticatedRequest,
    @Query() query: ListHelpArticlesQuery,
  ) {
    return this.articles.list(actor(request), query);
  }

  @Get('search')
  async pick(@Query() query: SearchHelpArticlesQuery) {
    return { items: await this.search.pick(query.q) };
  }

  @Get(':id')
  get(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.articles.get(actor(request), id);
  }

  @Roles(UserRole.AGENT, UserRole.MANAGER)
  @Post()
  create(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateHelpArticleDto,
  ) {
    return this.articles.create(actor(request), dto);
  }

  @Roles(UserRole.AGENT, UserRole.MANAGER)
  @Put(':id')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateHelpArticleDto,
  ) {
    return this.articles.update(actor(request), id, dto);
  }

  @Roles(UserRole.AGENT, UserRole.MANAGER)
  @Get(':id/contact-details')
  contactDetails(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.articles.contactDetails(actor(request), id);
  }

  @Roles(UserRole.AGENT, UserRole.MANAGER)
  @Post(':id/submit')
  @HttpCode(200)
  submit(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.articles.submit(actor(request), id);
  }

  @Roles(UserRole.MANAGER)
  @Post(':id/publish')
  @HttpCode(200)
  publish(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.articles.publish(actor(request), id);
  }

  @Roles(UserRole.MANAGER)
  @Post(':id/request-changes')
  @HttpCode(200)
  requestChanges(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: RequestChangesDto,
  ) {
    return this.articles.requestChanges(actor(request), id, dto.note);
  }

  @Roles(UserRole.MANAGER)
  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: ArticleReasonDto,
  ) {
    return this.articles.reject(actor(request), id, dto.reason);
  }

  @Roles(UserRole.MANAGER)
  @Post(':id/archive')
  @HttpCode(200)
  archive(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.articles.archive(actor(request), id);
  }

  @Roles(UserRole.MANAGER)
  @Post(':id/restore')
  @HttpCode(200)
  restore(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.articles.restore(actor(request), id);
  }

  @Put(':id/feedback')
  feedback(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: HelpFeedbackDto,
  ) {
    return this.articles.feedback(
      actor(request),
      id,
      dto.helpful,
      dto.fromSuggestion,
    );
  }

  /** Counts a reader opening the article (support staff are not counted). */
  @Post(':id/opened')
  @HttpCode(204)
  async opened(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: HelpOpenedDto,
  ) {
    await this.stats.recordOpen(actor(request), id, dto.source);
  }

  /** "This solved my problem" on an article suggested for a new ticket. */
  @Post(':id/solved')
  @HttpCode(204)
  async solved(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    await this.stats.recordSolved(actor(request), id);
  }

  @Get(':id/versions')
  versions(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.articles.versions(actor(request), id);
  }

  @Get(':id/versions/:versionId')
  version(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Param('versionId', ParseIdPipe) versionId: number,
  ) {
    return this.articles.version(actor(request), id, versionId);
  }

  @Post(':id/versions/:versionId/restore')
  @HttpCode(200)
  restoreVersion(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Param('versionId', ParseIdPipe) versionId: number,
  ) {
    return this.articles.restoreVersion(actor(request), id, versionId);
  }
}
