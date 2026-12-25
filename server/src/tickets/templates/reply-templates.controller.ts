import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../../common/input/ids';
import { AuthGuard } from '../../auth/auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UserRole } from '../../users/user-role.enum';
import type { UserRole as PrismaRole } from '../../../generated/prisma/client';
import {
  CreateReplyTemplateDto,
  UpdateReplyTemplateDto,
} from './reply-templates.dto';
import { ReplyTemplatesService } from './reply-templates.service';

type Request = { user: { sub: number; role: PrismaRole } };
const actor = (req: Request) => ({ id: req.user.sub, role: req.user.role });

@Controller()
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.AGENT, UserRole.MANAGER)
export class ReplyTemplatesController {
  constructor(private readonly templates: ReplyTemplatesService) {}

  @Get('reply-templates')
  list(@Req() req: Request) {
    return this.templates.list(actor(req));
  }

  @Post('reply-templates')
  create(@Req() req: Request, @Body() dto: CreateReplyTemplateDto) {
    return this.templates.create(actor(req), dto);
  }

  @Patch('reply-templates/:id')
  update(
    @Req() req: Request,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateReplyTemplateDto,
  ) {
    return this.templates.update(actor(req), id, dto);
  }

  @Delete('reply-templates/:id')
  remove(@Req() req: Request, @Param('id', ParseIdPipe) id: number) {
    return this.templates.remove(actor(req), id);
  }

  @Post('tickets/:ticketId/reply-templates/:id/render')
  @HttpCode(200)
  render(
    @Req() req: Request,
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.templates.render(actor(req), ticketId, id);
  }
}
