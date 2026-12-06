import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../auth/auth.guard';
import { jwtConstants } from '../auth/auth.constants';
import { FeatureGuard } from './feature.guard';
import { SystemSettingsController } from './system-settings.controller';
import { SystemSettingsService } from './system-settings.service';

@Global()
@Module({
  imports: [JwtModule.register({ secret: jwtConstants.secret })],
  controllers: [SystemSettingsController],
  providers: [AuthGuard, SystemSettingsService, FeatureGuard],
  exports: [SystemSettingsService, FeatureGuard],
})
export class SettingsModule {}
