import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import { UserRole as PrismaRole } from '../../generated/prisma/client';
import { ApprovalsService } from './approvals.service';

type Request = {
  user: { sub: number; role: PrismaRole; sessionVersion?: number };
};
const actor = (req: Request) => ({
  id: req.user.sub,
  role: req.user.role,
  sessionVersion: req.user.sessionVersion,
});
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class AdminPendingDto {
  @IsOptional()
  @IsNumberString({ no_symbols: true })
  cursor?: string;
}

class AdminReasonDto {
  /** Audited, and shown in the ticket's history for a skip. */
  @Transform(trim)
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}

class OnBehalfDto extends AdminReasonDto {
  /** The TicketApprover row to approve for. */
  @IsInt()
  @Min(1)
  approverId!: number;
}

/** Administrators move stuck approvals along: on behalf, or skipped. */
@Controller('admin/approvals')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AdminApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  pending(@Req() req: Request, @Query() query: AdminPendingDto) {
    return this.approvals.pendingForAdmin(
      actor(req),
      query.cursor ? Number(query.cursor) : undefined,
    );
  }

  @Post(':ticketId/approve-on-behalf')
  approveOnBehalf(
    @Req() req: Request,
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() dto: OnBehalfDto,
  ) {
    return this.approvals.approveOnBehalf(
      actor(req),
      ticketId,
      dto.approverId,
      dto.reason,
    );
  }

  @Post(':ticketId/skip')
  skip(
    @Req() req: Request,
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() dto: AdminReasonDto,
  ) {
    return this.approvals.skipByAdmin(actor(req), ticketId, dto.reason);
  }
}
