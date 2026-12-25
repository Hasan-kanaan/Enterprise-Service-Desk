import { Injectable, Logger } from '@nestjs/common';
import { LimitPolicies } from '../limits/limit-policies';
import { LimitsService } from '../limits/limits.service';
import { TooManyRequestsException } from '../limits/too-many-requests';
import {
  AccountLockedException,
  AccountLockService,
} from './account-lock.service';
import { knownDeviceId } from './known-device';
import { SignInWarningService } from './sign-in-warning.service';

export type SignInPlace = { ip: string; knownDevices?: string };

const TOO_MANY = 'Too many sign-in attempts.';

@Injectable()
export class SignInLimitsService {
  private readonly logger = new Logger(SignInLimitsService.name);

  constructor(
    private readonly limits: LimitsService,
    private readonly policies: LimitPolicies,
    private readonly warnings: SignInWarningService,
    private readonly locks: AccountLockService,
  ) {}

  async start(email: string, place: SignInPlace) {
    const failingAccounts = {
      ...this.policies.failingAccountsPerIp,
      key: this.limits.key('sign-in-spray', place.ip),
      weight: 0,
    };
    const { waitsMs } = await this.limits.take([
      {
        ...this.policies.signInsPerIp,
        key: this.limits.key('sign-in-ip', place.ip),
      },
      failingAccounts,
    ]);
    this.refuse(waitsMs);

    const device = await this.trustedDevice(email, place.knownDevices);
    const onePlace = {
      ...this.policies.signInFromOnePlace,
      key: device
        ? this.limits.key('sign-in-device', email, device)
        : this.limits.key('sign-in-place', email, place.ip),
    };
    const anywhere = {
      ...this.policies.signInFromAnywhere,
      key: this.limits.key('sign-in-account', email),
    };
    const attempt = await this.limits.attempt(
      device ? [onePlace] : [onePlace, anywhere],
    );
    this.refuse(attempt.waitsMs);
    const shared = device ? [] : [anywhere.key];
    const failures = Math.max(...attempt.attempts);
    const lockKey = this.limits.key('sign-in-locked', email);

    return {
      refuseWhenLocked: async (account?: { lockedAt?: Date | null }) => {
        if (device) return;
        const locked = account
          ? !!account.lockedAt
          : (await this.limits.used({
              ...this.policies.unknownLock,
              key: lockKey,
            })) > 0;
        if (!locked) return;
        throw new AccountLockedException();
      },
      succeeded: () => this.limits.forget([onePlace.key], shared),
      interrupted: () => this.limits.forget([], [onePlace.key, ...shared]),
      failed: async (userId?: number) => {
        if (attempt.attempts[0] === 1)
          await this.limits.take([{ ...failingAccounts, weight: 1 }]);
        if (userId !== undefined && failures >= this.policies.warnOwnerAfter)
          void this.warnings.warn(userId).catch((error: unknown) => {
            this.logger.warn({ msg: 'Could not warn an account owner', error });
          });
        const [fromHere, fromAnywhere = 0] = attempt.attempts;
        if (
          fromHere < this.policies.lockAfterFromOnePlace &&
          fromAnywhere < this.policies.lockAfterFromAnywhere
        )
          return;
        if (device)
          await this.limits.take([
            {
              ...this.policies.untrustedDevice,
              key: this.limits.key('sign-in-device-lost', email, device),
            },
          ]);
        if (userId === undefined)
          await this.limits.take([
            { ...this.policies.unknownLock, key: lockKey },
          ]);
        else await this.locks.lock(userId, failures);
        await this.limits.forget([onePlace.key, ...shared]);
        throw new AccountLockedException();
      },
    };
  }

  private async trustedDevice(email: string, cookie?: string) {
    const device = knownDeviceId(cookie, email);
    if (!device) return undefined;
    const lost = await this.limits.used({
      ...this.policies.untrustedDevice,
      key: this.limits.key('sign-in-device-lost', email, device),
    });
    return lost ? undefined : device;
  }

  async guardSetup<T>(
    ip: string,
    setup: () => Promise<T>,
    refused: (error: unknown) => boolean,
  ) {
    const key = this.limits.key('setup', ip);
    const { waitsMs } = await this.limits.attempt([
      { ...this.policies.setup, key },
    ]);
    this.refuse(waitsMs, 'Too many setup attempts.');
    try {
      const result = await setup();
      await this.limits.forget([key]);
      return result;
    } catch (error) {
      if (!refused(error)) await this.limits.forget([], [key]);
      throw error;
    }
  }

  async takeEmail(email: string) {
    const { waitsMs } = await this.limits.take([
      {
        ...this.policies.emailsPerAddress,
        key: this.limits.key('account-email', email.trim().toLowerCase()),
      },
    ]);
    this.refuse(waitsMs, 'Too many emails were requested for this address.');
  }

  private refuse(waitsMs: number[], reason = TOO_MANY) {
    const wait = Math.max(...waitsMs);
    if (wait > 0) throw new TooManyRequestsException(wait, reason);
  }
}
