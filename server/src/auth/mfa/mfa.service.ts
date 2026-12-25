import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Prisma, UserRole } from '../../../generated/prisma/client';
import { recordAudit } from '../../audit/audit';
import { PrismaService } from '../../prisma/prisma.service';
import {
  lockChangeableUser,
  lockUser,
  requireActiveActor,
  serializable,
} from '../../prisma/transactions';
import { manageableRoles } from '../../users/account-authority';
import { MailProvider } from '../mail.provider';
import {
  mfaNoticeEmail,
  mfaSetupCodeEmail,
  type MfaNotice,
} from '../security-email.templates';
import {
  challengeHash,
  decryptSecret,
  encryptSecret,
  looksLikeRecoveryCode,
  mfaKey,
  newChallengeToken,
  newRecoveryCodes,
  newTotpSecret,
  recoveryCodeHash,
} from './mfa-crypto';
import { base32Encode, otpauthUri, reusedTotp, verifyTotp } from './totp';
import {
  applyMfaRequirement,
  clearMfa,
  MFA_OPTIONAL_ROLES,
  mfaDecision,
  mfaRequiredFor,
  mfaRoleSettings,
  peopleToSignOut,
  type MfaRequirementScope,
} from './mfa-requirement';
import {
  EMAIL_SETUP_CODE_RESEND_MS,
  EMAIL_SETUP_CODE_TTL_MS,
  newEmailSetupCode,
  SETUP_CODE_ATTEMPTS,
  setupCodeHash,
  setupCodeKind,
  storeSetupCode,
} from './mfa-setup-code';

export const MFA_CHALLENGE_TTL_MS = 5 * 60_000;
export const MFA_CHALLENGE_ATTEMPTS = 5;
export const MFA_LOCK_AFTER_FAILURES = 10;
export const MFA_LOCK_MS = 15 * 60_000;
export const MFA_SETUP_TTL_MS = 15 * 60_000;
import { EmailCodeUndeliveredException } from './mfa-messages';
export { MFA_SETUP_REQUIRED_MESSAGE } from './mfa-messages';

type Db = Prisma.TransactionClient;
type Actor = {
  sub: number;
  sid: string;
  role: UserRole;
  displayName: string;
  email: string;
  sessionVersion: number;
};
type CodeCheck =
  | { ok: true; method: 'totp' | 'recovery'; recoveryCodesLeft?: number }
  | {
      ok: false;
      reason: 'invalid' | 'reused' | 'locked' | 'not-enabled';
      lockedUntil?: Date;
      justLocked?: boolean;
    };

type Failed = Exclude<CodeCheck, { ok: true }>;

const mailLogger = new Logger('MfaMail');

@Injectable()
export class MfaService {
  // Read at construction: without the key the server does not start.
  private readonly key = mfaKey();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailProvider,
  ) {}

  decision(userId: number) {
    return mfaDecision(this.prisma, userId);
  }

  async status(userId: number) {
    const [mfa, decision] = await Promise.all([
      this.prisma.userMfa.findUnique({ where: { userId } }),
      this.decision(userId),
    ]);
    const recoveryCodesLeft = mfa?.confirmedAt
      ? await this.prisma.mfaRecoveryCode.count({
          where: { userId, usedAt: null },
        })
      : 0;
    const now = new Date();
    return {
      enabled: !!mfa?.confirmedAt,
      required: decision.required,
      confirmedAt: mfa?.confirmedAt ?? null,
      recoveryCodesLeft,
      lockedUntil:
        mfa?.lockedUntil && mfa.lockedUntil > now ? mfa.lockedUntil : null,
    };
  }

  /** The password was right: the token for the code step, stored hashed. */
  async createChallenge(user: { id: number; sessionVersion: number }) {
    const token = newChallengeToken();
    const now = Date.now();
    await this.prisma.$transaction([
      this.prisma.mfaLoginChallenge.deleteMany({
        where: { userId: user.id, expiresAt: { lt: new Date(now) } },
      }),
      this.prisma.mfaLoginChallenge.create({
        data: {
          tokenHash: challengeHash(token),
          userId: user.id,
          sessionVersion: user.sessionVersion,
          expiresAt: new Date(now + MFA_CHALLENGE_TTL_MS),
        },
      }),
    ]);
    return {
      mfaRequired: true as const,
      challenge: token,
      expiresInSeconds: MFA_CHALLENGE_TTL_MS / 1000,
    };
  }

  /**
   * The code step of signing in. Returns the account to sign in; a wrong
   * code is counted (5 per challenge, 10 in a row lock codes for 15 minutes).
   */
  async completeChallenge(token: string, code: string) {
    const expired = new UnauthorizedException(
      'This sign-in step has expired. Sign in again.',
    );
    if (typeof token !== 'string' || !token || token.length > 200)
      throw expired;
    const now = new Date();
    const outcome = await serializable(this.prisma, async (db) => {
      const challenge = await db.mfaLoginChallenge.findUnique({
        where: { tokenHash: challengeHash(token) },
      });
      if (
        !challenge ||
        challenge.consumedAt ||
        challenge.expiresAt <= now ||
        challenge.attempts >= MFA_CHALLENGE_ATTEMPTS
      )
        return { expired: true as const };
      const user = await lockUser(db, challenge.userId);
      if (
        !user ||
        user.status !== 'ACTIVE' ||
        !user.activatedAt ||
        !user.password ||
        user.sessionVersion !== challenge.sessionVersion
      )
        return { expired: true as const };
      const check = await this.checkCode(db, user, code, {
        allowRecovery: true,
        context: 'sign-in',
        now,
        actorIsOwner: true,
      });
      await db.mfaLoginChallenge.update({
        where: { id: challenge.id },
        data: check.ok
          ? { consumedAt: now }
          : { attempts: { increment: check.reason === 'locked' ? 0 : 1 } },
      });
      return {
        user,
        check,
        attemptsLeft:
          MFA_CHALLENGE_ATTEMPTS -
          challenge.attempts -
          (check.ok || check.reason === 'locked' ? 0 : 1),
      };
    });
    if ('expired' in outcome) throw expired;
    const { user, check } = outcome;
    if (!check.ok) {
      await this.afterFailure(user.email, check);
      if (outcome.attemptsLeft <= 0) throw expired;
      throw this.failure(check, true);
    }
    if (check.method === 'recovery')
      await this.notify(user.email, {
        kind: 'recovery-code-used',
        left: check.recoveryCodesLeft ?? 0,
      });
    return {
      user,
      recoveryCodesLeft:
        check.method === 'recovery'
          ? (check.recoveryCodesLeft ?? 0)
          : undefined,
    };
  }

  /**
   * Starts setting up an authenticator. Replacing one needs a code from the
   * current app, which keeps working until the new one is confirmed.
   */
  async startSetup(actor: Actor, code?: string) {
    const now = new Date();
    const secret = newTotpSecret();
    const emailCode = newEmailSetupCode();
    const outcome = await serializable(this.prisma, async (db) => {
      const user = await requireActiveActor(db, {
        id: actor.sub,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
      });
      const current = await db.userMfa.findUnique({
        where: { userId: user.id },
      });
      if (current?.secret) {
        const check = await this.checkCode(db, user, code ?? '', {
          allowRecovery: false,
          context: 'replace authenticator',
          now,
          actorIsOwner: true,
        });
        if (!check.ok) return { check };
      }
      const pending = {
        pendingSecret: encryptSecret(this.key, user.id, secret),
        pendingExpiresAt: new Date(now.getTime() + MFA_SETUP_TTL_MS),
      };
      if (current) {
        if (current.secret && current.keyId !== this.key.id)
          throw new BadRequestException(
            'Two-step sign-in was saved with another key. Ask an administrator to reset it.',
          );
        await db.userMfa.update({
          where: { userId: user.id },
          data: { ...pending, keyId: this.key.id },
        });
      } else
        await db.userMfa.create({
          data: { userId: user.id, keyId: this.key.id, ...pending },
        });
      const issued = current?.secret
        ? undefined
        : await this.issueEmailCode(db, user.id, emailCode, now);
      return {
        userId: user.id,
        email: user.email,
        expiresAt: pending.pendingExpiresAt,
        issued,
      };
    });
    if (outcome.check) {
      await this.afterFailure(actor.email, outcome.check);
      throw this.failure(outcome.check);
    }
    const emailCodeStatus = outcome.issued
      ? await this.deliverEmailCode(outcome, outcome.issued, emailCode)
      : undefined;
    return {
      secret: base32Encode(secret),
      uri: otpauthUri(secret, outcome.email),
      expiresAt: outcome.expiresAt,
      ...(emailCodeStatus ? { emailCode: emailCodeStatus } : {}),
    };
  }

  async resendSetupEmailCode(actor: Actor) {
    const now = new Date();
    const emailCode = newEmailSetupCode();
    const outcome = await serializable(this.prisma, async (db) => {
      const user = await requireActiveActor(db, {
        id: actor.sub,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
      });
      const mfa = await db.userMfa.findUnique({ where: { userId: user.id } });
      if (
        mfa?.secret ||
        !mfa?.pendingSecret ||
        !mfa.pendingExpiresAt ||
        mfa.pendingExpiresAt <= now
      )
        throw new BadRequestException(
          'Start setting up the authenticator first.',
        );
      return {
        userId: user.id,
        email: user.email,
        issued: await this.issueEmailCode(db, user.id, emailCode, now),
      };
    });
    return {
      emailCode: await this.deliverEmailCode(
        outcome,
        outcome.issued,
        emailCode,
      ),
    };
  }

  private async issueEmailCode(
    db: Db,
    userId: number,
    emailCode: string,
    now: Date,
  ) {
    const codes = await db.mfaSetupCode.findMany({
      where: { userId, expiresAt: { gt: now } },
    });
    const previous = codes.find((row) => row.kind === 'EMAIL');
    const serverCode = codes.some((row) => row.kind === 'RECOVERY');
    if (
      previous &&
      previous.createdAt.getTime() > now.getTime() - EMAIL_SETUP_CODE_RESEND_MS
    )
      return { sent: false, serverCode };
    await storeSetupCode(db, this.key, userId, 'EMAIL', emailCode, now);
    return { sent: true, serverCode };
  }

  private async deliverEmailCode(
    to: { userId: number; email: string },
    issued: { sent: boolean; serverCode: boolean },
    emailCode: string,
  ): Promise<'sent' | 'already-sent' | 'failed'> {
    if (!issued.sent) return 'already-sent';
    try {
      const { subject, text, html } = mfaSetupCodeEmail(
        emailCode,
        EMAIL_SETUP_CODE_TTL_MS / 60_000,
      );
      await this.mail.sendNotification(to.email, subject, { text, html });
      return 'sent';
    } catch {
      mailLogger.warn('Two-step sign-in setup code not delivered');
      await this.prisma.mfaSetupCode.deleteMany({
        where: { userId: to.userId, kind: 'EMAIL' },
      });
      if (!issued.serverCode) throw new EmailCodeUndeliveredException();
      return 'failed';
    }
  }

  /** A valid code from the new app makes it the one in use. */
  async confirmSetup(actor: Actor, code: string, setupCode?: string) {
    const now = new Date();
    const outcome = await serializable(this.prisma, async (db) => {
      const user = await requireActiveActor(db, {
        id: actor.sub,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
      });
      const mfa = await db.userMfa.findUnique({ where: { userId: user.id } });
      if (
        !mfa?.pendingSecret ||
        !mfa.pendingExpiresAt ||
        mfa.pendingExpiresAt <= now
      )
        throw new BadRequestException(
          'Setup has expired. Start setting up the authenticator again.',
        );
      if (mfa.lockedUntil && mfa.lockedUntil > now) {
        const locked: Failed = {
          ok: false,
          reason: 'locked',
          lockedUntil: mfa.lockedUntil,
        };
        return { check: locked };
      }
      if (!mfa.secret) {
        const setupFailure = await this.checkSetupCode(
          db,
          user,
          setupCode,
          now,
        );
        if (setupFailure) return { setupFailure };
      }
      const secret = decryptSecret(
        this.key,
        mfa.keyId,
        user.id,
        mfa.pendingSecret,
      );
      const counter = verifyTotp(secret, code, now.getTime(), null);
      if (counter === null) {
        const check = await this.countFailure(
          db,
          user,
          mfa,
          now,
          'confirm authenticator',
        );
        return { check };
      }
      const first = !mfa.secret;
      await db.userMfa.update({
        where: { userId: user.id },
        data: {
          secret: mfa.pendingSecret,
          confirmedAt: now,
          pendingSecret: null,
          pendingExpiresAt: null,
          lastCounter: BigInt(counter),
          failedCount: 0,
          lockedUntil: null,
        },
      });
      await db.mfaSetupCode.deleteMany({ where: { userId: user.id } });
      const recoveryCodes = first
        ? await this.replaceRecoveryCodes(db, user.id)
        : undefined;
      await db.userSession.updateMany({
        where: { id: actor.sid, userId: user.id },
        data: { mfaSetupRequired: false, mfaVerifiedAt: now },
      });
      await db.refreshToken.updateMany({
        where: {
          userId: user.id,
          revokedAt: null,
          OR: [{ sessionId: null }, { NOT: { sessionId: actor.sid } }],
        },
        data: { revokedAt: now },
      });
      const signedOut = await db.userSession.updateMany({
        where: { userId: user.id, revokedAt: null, NOT: { id: actor.sid } },
        data: { revokedAt: now },
      });
      await recordAudit(db, {
        action: first ? 'mfa.enabled' : 'mfa.replaced',
        entityType: 'User',
        entityId: user.id,
        entityLabel: user.displayName,
        details: { otherSessionsSignedOut: signedOut.count },
      });
      return { first, recoveryCodes, email: user.email };
    });
    if ('setupFailure' in outcome)
      throw new BadRequestException(outcome.setupFailure);
    if (outcome.check) {
      await this.afterFailure(actor.email, outcome.check);
      throw this.failure(outcome.check);
    }
    await this.notify(outcome.email, {
      kind: outcome.first ? 'enabled' : 'replaced',
    });
    return {
      enabled: true,
      ...(outcome.recoveryCodes
        ? { recoveryCodes: outcome.recoveryCodes }
        : {}),
    };
  }

  async regenerateRecoveryCodes(actor: Actor, code: string) {
    const now = new Date();
    const outcome = await serializable(this.prisma, async (db) => {
      const user = await requireActiveActor(db, {
        id: actor.sub,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
      });
      const check = await this.checkCode(db, user, code, {
        allowRecovery: false,
        context: 'new recovery codes',
        now,
        actorIsOwner: true,
      });
      if (!check.ok) return { check };
      const recoveryCodes = await this.replaceRecoveryCodes(db, user.id);
      await recordAudit(db, {
        action: 'mfa.recovery_codes_created',
        entityType: 'User',
        entityId: user.id,
        entityLabel: user.displayName,
      });
      return { recoveryCodes };
    });
    if (outcome.check) {
      await this.afterFailure(actor.email, outcome.check);
      throw this.failure(outcome.check);
    }
    await this.notify(actor.email, { kind: 'recovery-codes' });
    return outcome;
  }

  /** Only when not required; needs a code (or a recovery code). */
  async disable(actor: Actor, code: string) {
    const now = new Date();
    const outcome = await serializable(this.prisma, async (db) => {
      const user = await requireActiveActor(db, {
        id: actor.sub,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
      });
      if (mfaRequiredFor(user, await mfaRoleSettings(db)))
        throw new ForbiddenException(
          'Two-step sign-in is required for your account. Replace your authenticator instead.',
        );
      const check = await this.checkCode(db, user, code, {
        allowRecovery: true,
        context: 'turn off',
        now,
        actorIsOwner: true,
      });
      if (!check.ok) return { check };
      await this.clear(db, user.id);
      await recordAudit(db, {
        action: 'mfa.disabled',
        entityType: 'User',
        entityId: user.id,
        entityLabel: user.displayName,
      });
      return { done: true };
    });
    if (outcome.check) {
      await this.afterFailure(actor.email, outcome.check);
      throw this.failure(outcome.check);
    }
    await this.notify(actor.email, { kind: 'disabled' });
    return { enabled: false };
  }

  /**
   * Clears someone's two-step sign-in and signs them out everywhere. The
   * super admin may reset admins and below; an admin, the roles they manage.
   * Needs a reason and a fresh code from the actor's own authenticator.
   */
  async reset(actor: Actor, targetId: number, reason: string, code: string) {
    const why = reason?.trim() ?? '';
    if (why.length < 3 || why.length > 500)
      throw new BadRequestException('Give a reason (3 to 500 characters)');
    const now = new Date();
    const outcome = await serializable(this.prisma, async (db) => {
      const user = await requireActiveActor(db, {
        id: actor.sub,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
      });
      const target = await lockChangeableUser(db, targetId);
      const check = await this.checkCode(db, user, code, {
        allowRecovery: false,
        context: 'reset another account',
        now,
        actorIsOwner: true,
      });
      if (!check.ok) return { check };
      if (!target) return { refusal: new NotFoundException('User not found') };
      const refusal =
        targetId === actor.sub
          ? new BadRequestException(
              'You cannot reset your own two-step sign-in',
            )
          : !manageableRoles(actor.role).includes(target.role)
            ? new ForbiddenException(
                'You cannot reset two-step sign-in for this account',
              )
            : !(await db.userMfa.findUnique({ where: { userId: target.id } }))
              ? new BadRequestException(
                  'This account has no two-step sign-in to reset',
                )
              : null;
      if (refusal) {
        await recordAudit(db, {
          action: 'mfa.reset_refused',
          entityType: 'User',
          entityId: target.id,
          entityLabel: target.displayName,
          details: { reason: why, refusal: refusal.message },
        });
        return { refusal };
      }
      await this.clear(db, target.id);
      await db.user.update({
        where: { id: target.id },
        data: { sessionVersion: { increment: 1 } },
      });
      await db.refreshToken.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: now },
      });
      const signedOut = await db.userSession.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await recordAudit(db, {
        action: 'mfa.reset',
        entityType: 'User',
        entityId: target.id,
        entityLabel: target.displayName,
        details: { reason: why, sessionsSignedOut: signedOut.count },
      });
      return { email: target.email };
    });
    if (outcome.check) {
      await this.afterFailure(actor.email, outcome.check);
      throw this.failure(outcome.check);
    }
    if (outcome.refusal) throw outcome.refusal;
    await this.notify(outcome.email, {
      kind: 'reset',
      by: actor.displayName,
      reason: why,
    });
    return { message: 'Two-step sign-in was reset' };
  }

  /**
   * Requires two-step sign-in for one manager, agent or employee, or stops
   * requiring it. Stopping never removes a set-up authenticator: the person
   * may then turn it off; wiping it is the reset.
   */
  async setRequired(actor: Actor, targetId: number, required: boolean) {
    const outcome = await serializable(this.prisma, async (db) => {
      await requireActiveActor(db, {
        id: actor.sub,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
      });
      const target = await lockChangeableUser(db, targetId);
      if (!target) throw new NotFoundException('User not found');
      if (
        !manageableRoles(actor.role).includes(target.role) ||
        !MFA_OPTIONAL_ROLES.includes(target.role)
      )
        throw new ForbiddenException(
          'You cannot change the two-step sign-in requirement for this account',
        );
      if (target.mfaRequired === required)
        return { changed: false, email: target.email, signedOut: 0 };
      await db.user.update({
        where: { id: target.id },
        data: { mfaRequired: required },
      });
      const { signedOut } = await applyMfaRequirement(db, {
        userId: target.id,
      });
      await recordAudit(db, {
        action: 'mfa.requirement_changed',
        entityType: 'User',
        entityId: target.id,
        entityLabel: target.displayName,
        before: { mfaRequired: !required },
        after: { mfaRequired: required },
        details: { signedOut: signedOut > 0 },
      });
      return { changed: true, email: target.email, signedOut };
    });
    if (outcome.changed)
      await this.notify(outcome.email, {
        kind: required ? 'required' : 'not-required',
        by: actor.displayName,
      });
    return { mfaRequired: required, signedOut: outcome.signedOut };
  }

  async requirementImpact(
    actor: Pick<Actor, 'role'>,
    query: { userId?: number; role?: UserRole },
  ) {
    let scope: MfaRequirementScope;
    if (query.userId !== undefined) {
      const target = await this.prisma.user.findUnique({
        where: { id: query.userId },
        select: { role: true },
      });
      if (!target) throw new NotFoundException('User not found');
      if (
        !manageableRoles(actor.role).includes(target.role) ||
        !MFA_OPTIONAL_ROLES.includes(target.role)
      )
        throw new ForbiddenException(
          'You cannot change the two-step sign-in requirement for this account',
        );
      scope = { userId: query.userId };
    } else if (query.role && MFA_OPTIONAL_ROLES.includes(query.role))
      scope = { roles: [query.role] };
    else throw new BadRequestException('Give a person or a role');
    return { people: await peopleToSignOut(this.prisma, scope) };
  }

  /**
   * A fresh code for a sensitive action (transfer ownership...), checked
   * inside the action's own transaction after the actor's row is locked.
   * Returns a failure to throw once that transaction has committed, so the
   * wrong code still counts.
   */
  async verifyForAction(
    db: Db,
    user: { id: number; displayName: string; role: UserRole },
    code: string,
    context: string,
  ) {
    return this.checkCode(db, user, code ?? '', {
      allowRecovery: false,
      context,
      now: new Date(),
      actorIsOwner: true,
    });
  }

  failure(check: Exclude<CodeCheck, { ok: true }>, signIn = false) {
    switch (check.reason) {
      case 'locked': {
        const retryAfter = Math.max(
          1,
          Math.ceil(((check.lockedUntil?.getTime() ?? 0) - Date.now()) / 1000),
        );
        return new HttpException(
          {
            statusCode: 429,
            message:
              'Too many wrong codes. Two-step sign-in is locked for 15 minutes.',
            retryAfter,
          },
          429,
        );
      }
      case 'not-enabled':
        return new BadRequestException('Two-step sign-in is not set up');
      case 'reused':
        return signIn
          ? new UnauthorizedException(
              'This code was already used. Wait for the next one.',
            )
          : new BadRequestException(
              'This code was already used. Wait for the next one.',
            );
      default:
        // Not 401 when signed in: the client would take it for an
        // expired session.
        return signIn
          ? new UnauthorizedException('The code is not valid')
          : new BadRequestException('The code is not valid');
    }
  }

  async afterFailure(email: string, check: Exclude<CodeCheck, { ok: true }>) {
    if (check.justLocked)
      await this.notify(email, {
        kind: 'locked',
        minutes: MFA_LOCK_MS / 60_000,
      });
  }

  private async checkSetupCode(
    db: Db,
    user: { id: number; displayName: string; role: UserRole },
    given: string | undefined,
    now: Date,
  ) {
    const supplied = typeof given === 'string' ? given.trim() : '';
    if (!supplied) return 'Enter the code we emailed you.';
    const kind = setupCodeKind(supplied);
    const invalid =
      kind === 'RECOVERY'
        ? 'The recovery code is not valid or has expired.'
        : 'The email code is not valid.';
    if (!kind) return invalid;
    const row = await db.mfaSetupCode.findUnique({
      where: { userId_kind: { userId: user.id, kind } },
    });
    if (!row || row.expiresAt <= now)
      return kind === 'EMAIL'
        ? 'The email code has expired. Start setup again to get a new one.'
        : invalid;
    const expected = Buffer.from(row.codeHash);
    const actual = Buffer.from(
      setupCodeHash(this.key, user.id, kind, supplied),
    );
    if (expected.length === actual.length && timingSafeEqual(expected, actual))
      return null;
    const attempts = row.attempts + 1;
    if (attempts >= SETUP_CODE_ATTEMPTS)
      await db.mfaSetupCode.delete({ where: { id: row.id } });
    else
      await db.mfaSetupCode.update({
        where: { id: row.id },
        data: { attempts },
      });
    await recordAudit(db, {
      action: 'mfa.code_failed',
      entityType: 'User',
      entityId: user.id,
      entityLabel: user.displayName,
      actor: { id: user.id, displayName: user.displayName, role: user.role },
      details: {
        context: kind === 'EMAIL' ? 'setup email code' : 'setup recovery code',
        reason: 'invalid',
        attempts,
      },
    });
    if (attempts >= SETUP_CODE_ATTEMPTS)
      return kind === 'EMAIL'
        ? 'Too many wrong email codes. Start setup again to get a new one.'
        : 'Too many wrong recovery codes. Run the server recovery again for a new one.';
    return invalid;
  }

  private async checkCode(
    db: Db,
    user: { id: number; displayName: string; role: UserRole },
    code: string,
    options: {
      allowRecovery: boolean;
      context: string;
      now: Date;
      actorIsOwner: boolean;
    },
  ): Promise<CodeCheck> {
    const { now } = options;
    const mfa = await db.userMfa.findUnique({ where: { userId: user.id } });
    if (!mfa?.secret) return { ok: false, reason: 'not-enabled' };
    if (mfa.lockedUntil && mfa.lockedUntil > now)
      return { ok: false, reason: 'locked', lockedUntil: mfa.lockedUntil };
    const given = (code ?? '').trim();
    if (/^\d{6}$/.test(given)) {
      const secret = decryptSecret(this.key, mfa.keyId, user.id, mfa.secret);
      const last = mfa.lastCounter === null ? null : Number(mfa.lastCounter);
      const counter = verifyTotp(secret, given, now.getTime(), last);
      if (counter !== null) {
        await db.userMfa.update({
          where: { userId: user.id },
          data: {
            lastCounter: BigInt(counter),
            failedCount: 0,
            lockedUntil: null,
          },
        });
        return { ok: true, method: 'totp' };
      }
      if (reusedTotp(secret, given, now.getTime(), last))
        return this.countFailure(db, user, mfa, now, options.context, 'reused');
    } else if (options.allowRecovery && looksLikeRecoveryCode(given)) {
      const used = await db.mfaRecoveryCode.updateMany({
        where: {
          userId: user.id,
          codeHash: recoveryCodeHash(this.key, given),
          usedAt: null,
        },
        data: { usedAt: now },
      });
      if (used.count === 1) {
        await db.userMfa.update({
          where: { userId: user.id },
          data: { failedCount: 0, lockedUntil: null },
        });
        const recoveryCodesLeft = await db.mfaRecoveryCode.count({
          where: { userId: user.id, usedAt: null },
        });
        await recordAudit(db, {
          action: 'mfa.recovery_code_used',
          entityType: 'User',
          entityId: user.id,
          entityLabel: user.displayName,
          actor: {
            id: user.id,
            displayName: user.displayName,
            role: user.role,
          },
          details: { context: options.context, recoveryCodesLeft },
        });
        return { ok: true, method: 'recovery', recoveryCodesLeft };
      }
    }
    return this.countFailure(db, user, mfa, now, options.context);
  }

  private async countFailure(
    db: Db,
    user: { id: number; displayName: string; role: UserRole },
    mfa: { failedCount: number },
    now: Date,
    context: string,
    reason: 'invalid' | 'reused' = 'invalid',
  ): Promise<Failed> {
    const failures = mfa.failedCount + 1;
    const justLocked = failures >= MFA_LOCK_AFTER_FAILURES;
    const lockedUntil = justLocked
      ? new Date(now.getTime() + MFA_LOCK_MS)
      : undefined;
    await db.userMfa.update({
      where: { userId: user.id },
      data: justLocked
        ? { failedCount: 0, lockedUntil }
        : { failedCount: failures },
    });
    const actor = {
      id: user.id,
      displayName: user.displayName,
      role: user.role,
    };
    await recordAudit(db, {
      action: 'mfa.code_failed',
      entityType: 'User',
      entityId: user.id,
      entityLabel: user.displayName,
      actor,
      details: { context, reason, failuresInARow: failures },
    });
    if (justLocked)
      await recordAudit(db, {
        action: 'mfa.locked',
        entityType: 'User',
        entityId: user.id,
        entityLabel: user.displayName,
        actor,
        details: { minutes: MFA_LOCK_MS / 60_000 },
      });
    return justLocked
      ? { ok: false, reason: 'locked', lockedUntil, justLocked }
      : { ok: false, reason };
  }

  private async replaceRecoveryCodes(db: Db, userId: number) {
    const codes = newRecoveryCodes();
    await db.mfaRecoveryCode.deleteMany({ where: { userId } });
    await db.mfaRecoveryCode.createMany({
      data: codes.map((code) => ({
        userId,
        codeHash: recoveryCodeHash(this.key, code),
      })),
    });
    return codes;
  }

  private clear(db: Db, userId: number) {
    return clearMfa(db, userId);
  }

  private async notify(email: string, notice: MfaNotice) {
    try {
      const { subject, text, html } = mfaNoticeEmail(notice);
      await this.mail.sendNotification(email, subject, { text, html });
    } catch {
      mailLogger.warn(`Two-step sign-in notice (${notice.kind}) not delivered`);
    }
  }
}
