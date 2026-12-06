import { HelpStatsService } from './help-stats.service';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { UserRole } from '../users/user-role.enum';
import {
  CreateHelpArticleDto,
  HelpFeedbackDto,
  HelpOpenedDto,
  ListHelpArticlesQuery,
  RequestChangesDto,
  UpdateHelpArticleDto,
} from './help-articles.dto';
import { HelpActor, HelpArticlesService } from './help-articles.service';

type AuthenticatedRequest = {
  user: { sub: number; role: UserRole; sessionVersion?: number };
};
const actor = (request: AuthenticatedRequest): HelpActor => ({
  id: request.user.sub,
  role: request.user.role,
  sessionVersion: request.user.sessionVersion,
});

@Controller('help/articles')
@UseGuards(AuthGuard)
export class HelpArticlesController {
  constructor(
    private readonly articles: HelpArticlesService,
    private readonly stats: HelpStatsService,
  ) {}

  @Get()
  list(
    @Req() request: AuthenticatedRequest,
    @Query() query: ListHelpArticlesQuery,
  ) {
    return this.articles.list(actor(request), query);
  }

  @Get(':id')
  get(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.articles.get(actor(request), id);
  }

  @Post()
  create(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateHelpArticleDto,
  ) {
    return this.articles.create(actor(request), dto);
  }

  @Put(':id')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateHelpArticleDto,
  ) {
    return this.articles.update(actor(request), id, dto);
  }

  @Post(':id/submit')
  @HttpCode(200)
  submit(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.articles.submit(actor(request), id);
  }

  @Post(':id/publish')
  @HttpCode(200)
  publish(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.articles.publish(actor(request), id);
  }

  @Post(':id/request-changes')
  @HttpCode(200)
  requestChanges(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RequestChangesDto,
  ) {
    return this.articles.requestChanges(actor(request), id, dto.note);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.articles.archive(actor(request), id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  restore(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.articles.restore(actor(request), id);
  }

  @Put(':id/feedback')
  feedback(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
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
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: HelpOpenedDto,
  ) {
    await this.stats.recordOpen(actor(request), id, dto.source);
  }

  /** "This solved my problem" on an article suggested for a new ticket. */
  @Post(':id/solved')
  @HttpCode(204)
  async solved(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    await this.stats.recordSolved(actor(request), id);
  }

  @Get(':id/versions')
  versions(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.articles.versions(actor(request), id);
  }

  @Get(':id/versions/:versionId')
  version(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Param('versionId', ParseIntPipe) versionId: number,
  ) {
    return this.articles.version(actor(request), id, versionId);
  }

  @Post(':id/versions/:versionId/restore')
  @HttpCode(200)
  restoreVersion(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Param('versionId', ParseIntPipe) versionId: number,
  ) {
    return this.articles.restoreVersion(actor(request), id, versionId);
  }
}
