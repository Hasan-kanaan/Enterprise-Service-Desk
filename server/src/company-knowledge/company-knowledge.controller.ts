import { FILE_NO_LONGER_AVAILABLE } from '../tickets/attachment-storage';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Param,
  type PipeTransform,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import type { Response } from 'express';
import { UserRole } from '../../generated/prisma/client';
import { PageQuery } from '../common/pagination';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import {
  CompanyKnowledgeDocumentFileInterceptor,
  CompanyKnowledgeFileInterceptor,
  CompanyKnowledgeUploadInterceptor,
} from './company-knowledge-upload.interceptor';
import { ResolveDoclingAttemptDto } from './dto/resolve-docling-attempt.dto';
import { PublishVersionDto } from './dto/publish-version.dto';
import { RejectVersionDto } from './dto/reject-version.dto';
import { SaveRevisionDto } from './dto/save-revision.dto';
import { SetFigureReviewDto } from './dto/set-figure-review.dto';
import { SearchKnowledgeDto } from './dto/search-knowledge.dto';
import {
  SetDocumentAudienceDto,
  UploadDocumentDto,
} from './dto/document-audience.dto';
import {
  ADMIN_AUDIENCES,
  CompanyKnowledgeSearchService,
} from './company-knowledge-search.service';

class ParseFigureKeyPipe implements PipeTransform<string, string> {
  transform(value: string) {
    if (!/^fig-[1-9]\d{0,5}$/.test(value))
      throw new BadRequestException('Invalid figure key');
    return value;
  }
}
import type { CompanyKnowledgeUpload } from './company-knowledge-upload.interceptor';
import {
  CompanyKnowledgeStorage,
  isMissingCompanyKnowledgeObject,
} from './company-knowledge.storage';
import { CompanyKnowledgeService } from './company-knowledge.service';

@Controller('company-knowledge')
@UseGuards(AuthGuard, RolesGuard)
/** Super admin edits (upload, review, publish); admins may only read. */
@Roles(UserRole.SUPER_ADMIN)
export class CompanyKnowledgeController {
  private readonly logger = new Logger(CompanyKnowledgeController.name);

  constructor(
    private readonly service: CompanyKnowledgeService,
    private readonly storage: CompanyKnowledgeStorage,
    private readonly searchService: CompanyKnowledgeSearchService,
  ) {}

  @Get('search')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  search(@Query() query: SearchKnowledgeDto) {
    return this.searchService.search({
      query: query.q,
      limit: query.limit,
      audiences: ADMIN_AUDIENCES,
    });
  }

  @Get('documents')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  list(@Query() query: PageQuery = {}) {
    return this.service.list(query);
  }

  @Post('documents')
  @UseInterceptors(
    CompanyKnowledgeDocumentFileInterceptor,
    CompanyKnowledgeUploadInterceptor,
  )
  upload(
    @UploadedFile() file: CompanyKnowledgeUpload,
    @Body() body: UploadDocumentDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.service.uploadNew(
      file,
      { id: request.user!.sub },
      body.audience,
    );
  }

  @Put('documents/:documentId/audience')
  setAudience(
    @Param('documentId', ParseIdPipe) documentId: number,
    @Body() body: SetDocumentAudienceDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.service.setAudience(
      documentId,
      body.audience,
      this.actor(request),
    );
  }

  @Post('documents/:documentId/versions')
  @UseInterceptors(
    CompanyKnowledgeFileInterceptor,
    CompanyKnowledgeUploadInterceptor,
  )
  uploadVersion(
    @Param('documentId', ParseIdPipe) documentId: number,
    @UploadedFile() file: CompanyKnowledgeUpload,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.service.uploadVersion(documentId, file, {
      id: request.user!.sub,
    });
  }

  @Post('versions/:versionId/retry')
  retry(@Param('versionId', ParseIdPipe) versionId: number) {
    return this.service.retry(versionId);
  }

  @Post('versions/:versionId/docling-attempts/:attemptId/resolve-unknown')
  resolveUnknownDoclingAttempt(
    @Param('versionId', ParseIdPipe) versionId: number,
    @Param('attemptId', ParseIdPipe) attemptId: number,
    @Body() body: ResolveDoclingAttemptDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const actor = request.user!;
    return this.service.resolveUnknownDoclingAttempt(
      versionId,
      attemptId,
      body.reason,
      {
        id: actor.sub,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
      },
    );
  }

  @Get('versions/:versionId/extracted-text')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  extractedText(@Param('versionId', ParseIdPipe) versionId: number) {
    return this.service.extractedText(versionId);
  }

  @Post('versions/:versionId/revisions')
  saveRevision(
    @Param('versionId', ParseIdPipe) versionId: number,
    @Body() body: SaveRevisionDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.service.saveRevision(
      versionId,
      { baseRevisionId: body.baseRevisionId, text: body.text },
      this.actor(request),
    );
  }

  @Put('versions/:versionId/revisions/:revisionId/figures/:figureKey/review')
  setFigureReviewed(
    @Param('versionId', ParseIdPipe) versionId: number,
    @Param('revisionId', ParseIdPipe) revisionId: number,
    @Param('figureKey', new ParseFigureKeyPipe()) figureKey: string,
    @Body() body: SetFigureReviewDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.service.setFigureReviewed(
      versionId,
      revisionId,
      figureKey,
      body.reviewed,
      this.actor(request),
    );
  }

  @Post('versions/:versionId/publish')
  publish(
    @Param('versionId', ParseIdPipe) versionId: number,
    @Body() body: PublishVersionDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.service.publish(
      versionId,
      body.revisionId,
      this.actor(request),
    );
  }

  @Post('versions/:versionId/search-index/retry')
  retrySearchIndex(@Param('versionId', ParseIdPipe) versionId: number) {
    return this.service.retrySearchIndex(versionId);
  }

  @Post('versions/:versionId/reject')
  reject(
    @Param('versionId', ParseIdPipe) versionId: number,
    @Body() body: RejectVersionDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.service.reject(versionId, body.reason, this.actor(request));
  }

  private actor(request: AuthenticatedRequest) {
    const actor = request.user!;
    return {
      id: actor.sub,
      role: actor.role,
      sessionVersion: actor.sessionVersion,
    };
  }

  @Get('documents/:documentId')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  details(@Param('documentId', ParseIdPipe) documentId: number) {
    return this.service.details(documentId);
  }

  @Get('versions/:versionId/download')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async download(
    @Param('versionId', ParseIdPipe) versionId: number,
    @Res({ passthrough: true }) response: Response,
  ) {
    const metadata = await this.service.downloadMetadata(versionId);
    const stream = this.storage.stream(metadata.storageKey);
    const file = new StreamableFile(stream, {
      type: metadata.contentType,
      disposition: `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(metadata.originalName).replace(/['()*]/g, (character) => '%' + character.charCodeAt(0).toString(16))}`,
      length: metadata.byteSize,
    });
    file.setErrorHandler((error, streamResponse) => {
      if (streamResponse.headersSent) {
        streamResponse.end();
        return;
      }
      const missing = isMissingCompanyKnowledgeObject(error);
      streamResponse.statusCode = missing ? 404 : 503;
      streamResponse.send(
        JSON.stringify({
          statusCode: missing ? 404 : 503,
          message: missing
            ? FILE_NO_LONGER_AVAILABLE
            : 'Company document storage download failed',
        }),
      );
    });
    file.setErrorLogger((error) => {
      const missing = isMissingCompanyKnowledgeObject(error);
      this.logger.error(
        `Company document stream failed: status=${missing ? 404 : 503}`,
      );
    });
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader(
      'Content-Security-Policy',
      "sandbox; default-src 'none'",
    );
    return file;
  }
}
