import {
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ParseIdPipe } from '../common/input/ids';
import { UserRole } from '../users/user-role.enum';
import { ListMissingArticlesQuery } from './missing-articles.dto';
import { MissingArticlesService } from './missing-articles.service';

@Controller('help/missing-articles')
@UseGuards(AuthGuard, RolesGuard)
export class MissingArticlesController {
  constructor(private readonly missing: MissingArticlesService) {}

  @Get()
  @Roles(UserRole.AGENT, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  @Header('Cache-Control', 'no-store')
  list(@Query() query: ListMissingArticlesQuery) {
    return this.missing.list(query);
  }

  @Post(':id/dismiss')
  @HttpCode(204)
  @Roles(UserRole.MANAGER, UserRole.SUPER_ADMIN)
  async dismiss(@Param('id', ParseIdPipe) id: number) {
    await this.missing.setDismissed(id, true);
  }

  @Post(':id/restore')
  @HttpCode(204)
  @Roles(UserRole.MANAGER, UserRole.SUPER_ADMIN)
  async restore(@Param('id', ParseIdPipe) id: number) {
    await this.missing.setDismissed(id, false);
  }
}
