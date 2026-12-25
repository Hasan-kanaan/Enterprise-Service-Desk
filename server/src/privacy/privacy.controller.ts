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
  Res,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import type { Response } from 'express';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import { DataExportService } from './exports/data-export.service';
import {
  EraseUserDto,
  PlaceLegalHoldDto,
  ReleaseLegalHoldDto,
  RequestExportDto,
  RetentionSettingsDto,
} from './privacy.dto';
import { PrivacyService } from './privacy.service';
import { RetentionService } from './retention.service';

type SignedIn = AuthenticatedRequest & {
  user: NonNullable<AuthenticatedRequest['user']>;
};
const exportActor = (request: SignedIn) => ({
  id: request.user.sub,
  role: request.user.role,
  sessionVersion: request.user.sessionVersion,
});

/** The public privacy notice, read before signing in. */
@Controller('privacy')
export class PublicPrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Get()
  notice() {
    return this.privacy.publicNotice();
  }
}

@Controller()
@UseGuards(AuthGuard, RolesGuard)
export class PrivacyController {
  constructor(
    private readonly privacy: PrivacyService,
    private readonly retention: RetentionService,
    private readonly exports: DataExportService,
  ) {}

  /** Admins read the periods; only the super admin changes them. */
  @Get('settings/retention')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  retentionSettings() {
    return this.privacy.retentionSettings();
  }

  @Put('settings/retention')
  @Roles(UserRole.SUPER_ADMIN)
  updateRetention(@Req() request: SignedIn, @Body() dto: RetentionSettingsDto) {
    return this.privacy.updateRetention(request.user, dto);
  }

  /** How many tickets the periods in the body would anonymize, and when. */
  @Post('settings/retention/preview')
  @HttpCode(200)
  @Roles(UserRole.SUPER_ADMIN)
  preview(@Body() dto: RetentionSettingsDto) {
    return this.privacy.preview(dto);
  }

  /** People automatic erasure is waiting on (admin home). */
  @Get('privacy/erasure-blocked')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  blockedErasures() {
    return this.retention.blockedErasures();
  }

  @Get('legal-holds')
  @Roles(UserRole.SUPER_ADMIN)
  holds(@Query('released') released?: string) {
    return this.privacy.holds(released === 'true');
  }

  @Post('legal-holds')
  @Roles(UserRole.SUPER_ADMIN)
  placeHold(@Req() request: SignedIn, @Body() dto: PlaceLegalHoldDto) {
    return this.privacy.placeHold(request.user, dto);
  }

  @Post('legal-holds/:id/release')
  @HttpCode(200)
  @Roles(UserRole.SUPER_ADMIN)
  releaseHold(
    @Req() request: SignedIn,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: ReleaseLegalHoldDto,
  ) {
    return this.privacy.releaseHold(request.user, id, dto.reason);
  }

  @Get('users/:id/erasure-check')
  @Roles(UserRole.SUPER_ADMIN)
  erasureCheck(@Param('id', ParseIdPipe) id: number) {
    return this.privacy.erasureCheck(id);
  }

  @Post('users/:id/erase')
  @HttpCode(200)
  @Roles(UserRole.SUPER_ADMIN)
  erase(
    @Req() request: SignedIn,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: EraseUserDto,
  ) {
    return this.privacy.erase(request.user, id, dto);
  }

  @Post('exports')
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.AGENT,
    UserRole.MANAGER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  requestExport(@Req() request: SignedIn, @Body() dto: RequestExportDto) {
    return this.exports.request(exportActor(request), dto);
  }

  @Get('exports')
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.AGENT,
    UserRole.MANAGER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  myExports(@Req() request: SignedIn) {
    return this.exports.mine(exportActor(request));
  }

  /** Every export anyone asked for (data protection page). */
  @Get('exports/all')
  @Roles(UserRole.SUPER_ADMIN)
  allExports() {
    return this.exports.all();
  }

  @Get('exports/:id/file')
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.AGENT,
    UserRole.MANAGER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  async download(
    @Req() request: SignedIn,
    @Param('id', ParseIdPipe) id: number,
    @Res() response: Response,
  ) {
    const file = await this.exports.download(exportActor(request), id);
    response.setHeader(
      'Content-Type',
      file.format === 'ZIP' ? 'application/zip' : 'text/csv; charset=utf-8',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.end(file.bytes);
  }
}
