import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../../common/input/ids';
import { AuthGuard } from '../../auth/auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UserRole } from '../../users/user-role.enum';
import {
  CreateSavedViewDto,
  SavedViewListDto,
  UpdateSavedViewDto,
} from './saved-ticket-views.dto';
import { SavedTicketViewsService } from './saved-ticket-views.service';

type Request = { user: { sub: number } };

/** Saved work-list views for support staff; each person sees only their own. */
@Controller('ticket-views')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.AGENT, UserRole.MANAGER)
export class SavedTicketViewsController {
  constructor(private readonly views: SavedTicketViewsService) {}

  @Get()
  list(@Req() req: Request, @Query() query: SavedViewListDto) {
    return this.views.list(req.user.sub, query.page);
  }

  @Post()
  create(@Req() req: Request, @Body() dto: CreateSavedViewDto) {
    return this.views.create(req.user.sub, dto);
  }

  @Patch(':id')
  update(
    @Req() req: Request,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateSavedViewDto,
  ) {
    return this.views.update(req.user.sub, id, dto);
  }

  @Delete(':id')
  remove(@Req() req: Request, @Param('id', ParseIdPipe) id: number) {
    return this.views.remove(req.user.sub, id);
  }
}
