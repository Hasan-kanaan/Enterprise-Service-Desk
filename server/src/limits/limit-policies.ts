import { positiveInteger } from '../security/security.config';
import type { LimitRule, SlowdownRule } from './limit-store';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type Limit = Omit<LimitRule, 'key' | 'weight'>;
type Slowdown = Omit<SlowdownRule, 'key'>;

export class LimitPolicies {
  person: Limit = {
    limit: positiveInteger(process.env, 'RATE_LIMIT_API_MAX', 600),
    windowMs: MINUTE,
  };
  visitor: Limit = {
    limit: positiveInteger(process.env, 'RATE_LIMIT_IP_MAX', 3000),
    windowMs: MINUTE,
  };
  refresh: Limit = { limit: 60, windowMs: MINUTE };
  links: Limit = { limit: 600, windowMs: 10 * MINUTE };
  codes: Limit = { limit: 600, windowMs: 10 * MINUTE };
  emailsPerIp: Limit = { limit: 100, windowMs: 10 * MINUTE };
  emailsPerAddress: Limit = { limit: 5, windowMs: HOUR };
  signInsPerIp: Limit = { limit: 1500, windowMs: 10 * MINUTE };
  failingAccountsPerIp: Limit = { limit: 100, windowMs: 10 * MINUTE };

  signInFromOnePlace: Slowdown = {
    freeAttempts: 5,
    firstWaitMs: 30 * SECOND,
    longestWaitMs: 15 * MINUTE,
    forgetAfterMs: HOUR,
  };
  signInFromAnywhere: Slowdown = {
    freeAttempts: 20,
    firstWaitMs: MINUTE,
    longestWaitMs: 15 * MINUTE,
    forgetAfterMs: HOUR,
  };
  setup: Slowdown = {
    freeAttempts: 5,
    firstWaitMs: MINUTE,
    longestWaitMs: 15 * MINUTE,
    forgetAfterMs: HOUR,
  };
  warnOwnerAfter = 10;
  lockAfterFromOnePlace = 11;
  lockAfterFromAnywhere = 25;
  unknownLock: Limit = { limit: 1, windowMs: 30 * DAY };
  untrustedDevice: Limit = { limit: 1, windowMs: 180 * DAY };
}
