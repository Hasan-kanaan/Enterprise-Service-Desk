import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PageNumbers } from '../common/pagination';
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

class ListApprovalsDto extends PageNumbers {
  @IsOptional()
  @IsIn(['pending', 'all'])
  show?: 'pending' | 'all';

  @IsOptional()
  @IsNumberString({ no_symbols: true })
  cursor?: string;
}

class ApproveDto {
  /** Optional note, shown to the other approvers. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

class DeclineApprovalDto {
  /** Shown to the requester. Text only: no category for approvers. */
  @Transform(trim)
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  reason!: string;
}

class ApprovalTextDto {
  /** A question for the requester, or the requester's answer. Text only. */
  @Transform(trim)
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  text!: string;
}

/** Every role can be asked to approve, admin accounts included. */
@Controller('approvals')
@UseGuards(AuthGuard, RolesGuard)
@Roles(
  UserRole.EMPLOYEE,
  UserRole.AGENT,
  UserRole.MANAGER,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
)
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  list(@Req() req: Request, @Query() query: ListApprovalsDto) {
    return this.approvals.list(
      actor(req),
      query.show !== 'all',
      query.cursor ? Number(query.cursor) : undefined,
      query,
    );
  }

  /** For the navigation: show Approvals to anyone ever asked, with a count. */
  @Get('summary')
  summary(@Req() req: Request) {
    return this.approvals.summary(actor(req));
  }

  @Get(':ticketId')
  detail(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
  ) {
    return this.approvals.detail(actor(req), ticketId);
  }

  @Post(':ticketId/approve')
  approve(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Body() dto: ApproveDto,
  ) {
    return this.approvals.decide(actor(req), ticketId, 'APPROVED', dto.comment);
  }

  /** An undecided approver asks the requester something before deciding. */
  @Post(':ticketId/questions')
  ask(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Body() dto: ApprovalTextDto,
  ) {
    return this.approvals.ask(actor(req), ticketId, dto.text);
  }

  /** The requester answers a question on their own request. */
  @Post(':ticketId/questions/:questionId/answer')
  answer(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Param('questionId', ParseIdPipe) questionId: number,
    @Body() dto: ApprovalTextDto,
  ) {
    return this.approvals.answer(actor(req), ticketId, questionId, dto.text);
  }

  @Post(':ticketId/decline')
  decline(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Body() dto: DeclineApprovalDto,
  ) {
    return this.approvals.decide(actor(req), ticketId, 'DECLINED', dto.reason);
  }
}
