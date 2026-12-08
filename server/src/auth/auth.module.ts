import { AccountSecurityService } from './account-security.service';
import { MailModule } from './mail.module';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
import { ProfileController } from './profile.controller';
import { RolesGuard } from './roles.guard';
import { jwtConstants } from './auth.constants';

@Module({
  imports: [
    MailModule,
    UsersModule,
    JwtModule.register({
      secret: jwtConstants.secret,
      signOptions: { expiresIn: '1h' },
    }),
  ],
  controllers: [AuthController, ProfileController],
  providers: [AccountSecurityService, AuthService, AuthGuard, RolesGuard],
  exports: [AuthGuard, RolesGuard, AccountSecurityService],
})
export class AuthModule {}
