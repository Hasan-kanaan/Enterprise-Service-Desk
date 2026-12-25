import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../../common/input/ids';
import { AuthGuard, type AuthenticatedRequest } from '../auth.guard';
import { Roles } from '../roles.decorator';
import { RolesGuard } from '../roles.guard';
import { UserRole } from '../../users/user-role.enum';
import {
  MfaCodeDto,
  MfaOptionalCodeDto,
  MfaRequiredDto,
  MfaRequirementImpactDto,
  MfaResetDto,
  MfaSetupConfirmDto,
} from '../dto/mfa.dto';
import { MfaService } from './mfa.service';

type SignedIn = AuthenticatedRequest & {
  user: NonNullable<AuthenticatedRequest['user']>;
};

@Controller()
@UseGuards(AuthGuard)
export class MfaController {
  constructor(private readonly mfa: MfaService) {}

  @Get('auth/mfa')
  status(@Req() request: SignedIn) {
    return this.mfa.status(request.user.sub);
  }

  /** Set up an authenticator, or start replacing it (needs a current code). */
  @Post('auth/mfa/setup')
  @HttpCode(200)
  setup(@Req() request: SignedIn, @Body() dto: MfaOptionalCodeDto) {
    return this.mfa.startSetup(request.user, dto.code);
  }

  @Post('auth/mfa/setup/email-code')
  @HttpCode(200)
  resendEmailCode(@Req() request: SignedIn) {
    return this.mfa.resendSetupEmailCode(request.user);
  }

  @Post('auth/mfa/setup/confirm')
  @HttpCode(200)
  confirm(@Req() request: SignedIn, @Body() dto: MfaSetupConfirmDto) {
    return this.mfa.confirmSetup(request.user, dto.code, dto.setupCode);
  }

  @Get('auth/mfa/requirement-impact')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  requirementImpact(
    @Req() request: SignedIn,
    @Query() query: MfaRequirementImpactDto,
  ) {
    return this.mfa.requirementImpact(request.user, query);
  }

  @Post('auth/mfa/recovery-codes')
  @HttpCode(200)
  recoveryCodes(@Req() request: SignedIn, @Body() dto: MfaCodeDto) {
    return this.mfa.regenerateRecoveryCodes(request.user, dto.code);
  }

  @Post('auth/mfa/disable')
  @HttpCode(200)
  disable(@Req() request: SignedIn, @Body() dto: MfaCodeDto) {
    return this.mfa.disable(request.user, dto.code);
  }

  @Post('users/:id/mfa/reset')
  @HttpCode(200)
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  reset(
    @Req() request: SignedIn,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: MfaResetDto,
  ) {
    return this.mfa.reset(request.user, id, dto.reason, dto.code);
  }

  /** Require two-step sign-in for one manager, agent or employee. */
  @Patch('users/:id/mfa-required')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  setRequired(
    @Req() request: SignedIn,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: MfaRequiredDto,
  ) {
    return this.mfa.setRequired(request.user, id, dto.required);
  }
}
