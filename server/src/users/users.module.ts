import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { jwtConstants } from '../auth/auth.constants';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { LineManagersService } from './line-managers.service';
import { UsersImportController } from './import/users-import.controller';
import { UsersImportService } from './import/users-import.service';

@Module({
  imports: [JwtModule.register({ secret: jwtConstants.secret })],
  controllers: [UsersImportController, UsersController],
  providers: [
    UsersService,
    LineManagersService,
    UsersImportService,
    AuthGuard,
    RolesGuard,
  ],
  exports: [UsersService, LineManagersService],
})
export class UsersModule {}
