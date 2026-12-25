import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import {
  Controller,
  Get,
  UseGuards,
  Patch,
  Param,
  Req,
  Body,
  Query,
  Put,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UserRole } from './user-role.enum';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { UserRole as PrismaUserRole } from '../../generated/prisma/client';
import { UsersService } from './users.service';
import { ListUsersDto } from './dto/list-users.dto';
import { UpdateLineManagersDto } from './dto/update-line-managers.dto';
import { LineManagersService } from './line-managers.service';
import { UpdateUserMetadataDto } from './dto/update-user-metadata.dto';

@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly lineManagers: LineManagersService,
  ) {}

  /** Your own line managers, for the profile and the watcher quick pick. */
  @Get('profile/line-managers')
  @UseGuards(AuthGuard)
  ownLineManagers(@Req() request: { user: { sub: number } }) {
    return this.lineManagers.own(request.user.sub);
  }

  @Get('profile/details')
  @UseGuards(AuthGuard)
  ownDetails(@Req() request: { user: { sub: number } }) {
    return this.usersService.ownDetails(request.user.sub);
  }

  @Get(':userId/line-managers')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  lineManagersOf(@Param('userId', ParseIdPipe) id: number) {
    return this.lineManagers.forUser(id);
  }

  @Put(':userId/line-managers')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  replaceLineManagers(
    @Param('userId', ParseIdPipe) id: number,
    @Body() dto: UpdateLineManagersDto,
    @Req()
    request: {
      user: {
        sub: number;
        role: PrismaUserRole;
        sessionVersion: number;
        sid: string;
      };
    },
  ) {
    return this.lineManagers.replace(
      { ...request.user, id: request.user.sub },
      id,
      dto,
    );
  }

  @Patch('profile')
  @UseGuards(AuthGuard)
  updateOwnProfile(
    @Body() dto: UpdateUserMetadataDto,
    @Req()
    request: {
      user: {
        sub: number;
        role: PrismaUserRole;
        sessionVersion: number;
        sid: string;
      };
    },
  ) {
    return this.usersService.updateOwnMetadata(
      { ...request.user, id: request.user.sub },
      dto,
    );
  }

  @Patch(':userId')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  updateMetadata(
    @Param('userId', ParseIdPipe) id: number,
    @Body() dto: UpdateUserMetadataDto,
    @Req()
    request: {
      user: {
        sub: number;
        role: PrismaUserRole;
        sessionVersion: number;
        sid: string;
      };
    },
  ) {
    return this.usersService.updateMetadata(
      { ...request.user, id: request.user.sub },
      id,
      dto,
    );
  }

  @Get(':userId/role-impact')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  roleImpact(
    @Param('userId', ParseIdPipe) id: number,
    @Query() query: UpdateUserRoleDto,
    @Req()
    request: {
      user: { sub: number; role: PrismaUserRole; sessionVersion: number };
    },
  ) {
    return this.usersService.roleImpact(
      { ...request.user, id: request.user.sub },
      id,
      query.role,
    );
  }

  @Patch(':userId/role')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  updateRole(
    @Param('userId', ParseIdPipe) id: number,
    @Body() dto: UpdateUserRoleDto,
    @Req()
    request: {
      user: {
        sub: number;
        role: PrismaUserRole;
        sessionVersion: number;
        sid: string;
      };
    },
  ) {
    return this.usersService.updateRole(
      { ...request.user, id: request.user.sub },
      id,
      dto.role,
    );
  }

  @Patch(':userId/status')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  updateStatus(
    @Param('userId', ParseIdPipe) id: number,
    @Body() dto: UpdateUserStatusDto,
    @Req()
    request: {
      user: {
        sub: number;
        role: PrismaUserRole;
        sessionVersion: number;
        sid: string;
      };
    },
  ) {
    return this.usersService.updateStatus(
      {
        id: request.user.sub,
        role: request.user.role,
        sessionVersion: request.user.sessionVersion,
        sid: request.user.sid,
      },
      id,
      dto.status,
    );
  }

  @Get()
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  findAll(@Query() query: ListUsersDto) {
    return this.usersService.findAll(query);
  }
}
