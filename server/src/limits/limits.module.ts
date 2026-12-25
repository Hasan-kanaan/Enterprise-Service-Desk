import { Global, Module } from '@nestjs/common';
import { LimitPolicies } from './limit-policies';
import { LimitsService } from './limits.service';

@Global()
@Module({
  providers: [
    LimitsService,
    { provide: LimitPolicies, useFactory: () => new LimitPolicies() },
  ],
  exports: [LimitsService, LimitPolicies],
})
export class LimitsModule {}
