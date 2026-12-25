import type { NestExpressApplication } from '@nestjs/platform-express';
import { LimitPolicies } from '../src/limits/limit-policies';
import { configureHttpSecurity } from '../src/security/http-security';

export function configureTestSecurity(app: NestExpressApplication) {
  const policies: LimitPolicies = app.get(LimitPolicies);
  for (const policy of Object.values(policies) as unknown[]) {
    if (!policy || typeof policy !== 'object') continue;
    if ('limit' in policy) policy.limit = 100_000;
    if ('freeAttempts' in policy) policy.freeAttempts = 100_000;
  }
  configureHttpSecurity(app, { NODE_ENV: 'test' });
}
