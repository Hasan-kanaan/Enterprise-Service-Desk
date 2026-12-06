import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FeatureKey, SystemSettingsService } from './system-settings.service';

const FEATURE = 'requiredFeature';
/** Rejects the route with 403 "Disabled by administration" when the switch is off. */
export const RequireFeature = (key: FeatureKey) => SetMetadata(FEATURE, key);

@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly settings: SystemSettingsService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const key = this.reflector.getAllAndOverride<FeatureKey | undefined>(
      FEATURE,
      [context.getHandler(), context.getClass()],
    );
    if (key) await this.settings.requireFeature(key);
    return true;
  }
}
