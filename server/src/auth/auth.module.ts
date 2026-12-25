import { OwnershipController } from './ownership.controller';
import { OwnershipService } from './ownership.service';
import { AccountSecurityService } from './account-security.service';
import { MailModule } from './mail.module';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SignInLimitsService } from './sign-in-limits.service';
import { AccountLockService } from './account-lock.service';
import { SignInWarningService } from './sign-in-warning.service';
import { AuthGuard } from './auth.guard';
import { ProfileController } from './profile.controller';
import { RolesGuard } from './roles.guard';
import { MfaService } from './mfa/mfa.service';
import { MfaController } from './mfa/mfa.controller';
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
  controllers: [
    AuthController,
    ProfileController,
    MfaController,
    OwnershipController,
  ],
  providers: [
    AccountSecurityService,
    AuthService,
    AuthGuard,
    RolesGuard,
    MfaService,
    OwnershipService,
    SignInLimitsService,
    SignInWarningService,
    AccountLockService,
  ],
  exports: [AuthGuard, RolesGuard, AccountSecurityService, MfaService],
})
export class AuthModule {}
