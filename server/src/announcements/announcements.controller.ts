import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from '../users/user-role.enum';
import { UserRole as PrismaRole } from '../../generated/prisma/client';
import {
  CreateAnnouncementDto,
  EndAnnouncementDto,
  UpdateAnnouncementDto,
} from './announcements.dto';
import { AnnouncementsService } from './announcements.service';

type Request = {
  user: { sub: number; role: PrismaRole; sessionVersion: number };
};
const actor = (req: Request) => ({
  id: req.user.sub,
  role: req.user.role,
  sessionVersion: req.user.sessionVersion,
});

@Controller('announcements')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AnnouncementsController {
  constructor(private readonly service: AnnouncementsService) {}

  /** The banner: every signed-in user. */
  @Get('active')
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.AGENT,
    UserRole.MANAGER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  active() {
    return this.service.active();
  }

  @Get()
  list() {
    return this.service.list();
  }

  @Post()
  create(@Req() req: Request, @Body() dto: CreateAnnouncementDto) {
    return this.service.create(dto, actor(req));
  }

  @Patch(':id')
  update(
    @Req() req: Request,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateAnnouncementDto,
  ) {
    return this.service.update(id, dto, actor(req));
  }

  @Post(':id/end')
  end(
    @Req() req: Request,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: EndAnnouncementDto,
  ) {
    return this.service.end(id, dto.expectedUpdatedAt, actor(req));
  }

  @Delete(':id')
  remove(@Req() req: Request, @Param('id', ParseIdPipe) id: number) {
    return this.service.remove(id, actor(req));
  }
}
