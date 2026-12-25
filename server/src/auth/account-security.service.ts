import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import {
  AccountActionType,
  Prisma,
  UserRole,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  assertChangeableAccount,
  isReadOnlyAccount,
  lockUser,
  requireActiveActor,
  serializable,
} from '../prisma/transactions';
import { validTimezone } from '../tickets/sla';
import { SetupDto } from './dto/setup.dto';
import { assertPassword, assertPasswordPolicy } from './password';
import { MailProvider, mailConfig, mailLogger } from './mail.provider';
import { recordAudit } from '../audit/audit';

export const actionHash = (token: string) =>
  createHash('sha256').update(token).digest('hex');
export const manageableAccountRoles = (role: UserRole): UserRole[] =>
  role === 'SUPER_ADMIN'
    ? ['ADMIN', 'MANAGER', 'AGENT', 'EMPLOYEE']
    : role === 'ADMIN'
      ? ['MANAGER', 'AGENT', 'EMPLOYEE']
      : [];
const generic = 'If an eligible account exists, instructions have been sent.';
@Injectable()
export class AccountSecurityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailProvider,
  ) {}

  async issue(
    userId: number,
    type: AccountActionType,
    actor?: { id: number; role: UserRole; sessionVersion: number },
  ) {
    const outcome = await this.issueWithReason(userId, type, actor);
    return outcome === 'THROTTLED' || outcome === 'INELIGIBLE'
      ? ('NOT_SENT' as const)
      : outcome;
  }

  /**
   * The activation email for an account queued by a user import. Unlike
   * `issue()`, says why nothing was sent, so the worker can retry a throttled
   * send later and drop one for an account that no longer needs it.
   */
  issueInvitation(userId: number) {
    return this.issueWithReason(userId, 'ACCOUNT_ACTIVATION', undefined, true);
  }

  private async issueWithReason(
    userId: number,
    type: AccountActionType,
    actor?: { id: number; role: UserRole; sessionVersion: number },
    imported = false,
  ): Promise<'SENT' | 'FAILED' | 'THROTTLED' | 'INELIGIBLE'> {
    const raw = randomBytes(32).toString('base64url');
    const issued = await serializable(this.prisma, async (db) => {
      if (actor) {
        for (const id of [...new Set([actor.id, userId])].sort((a, b) => a - b))
          await lockUser(db, id);
        await requireActiveActor(db, actor);
      }
      const user = await lockUser(db, userId);
      if (actor) {
        assertChangeableAccount(user);
        if (!user || !manageableAccountRoles(actor.role).includes(user.role))
          throw new ForbiddenException('No account management authority');
      }
      if (
        !user ||
        isReadOnlyAccount(user) ||
        user.status !== 'ACTIVE' ||
        (type === 'ACCOUNT_ACTIVATION'
          ? !!user.activatedAt || !!user.password
          : !user.activatedAt || !user.password)
      )
        return 'INELIGIBLE' as const;
      const now = new Date();
      const recent = await db.accountActionToken.findFirst({
        where: {
          userId,
          type,
          createdAt: { gt: new Date(now.getTime() - 60000) },
        },
      });
      if (recent) return 'THROTTLED' as const;
      await this.replaceActionToken(db, userId, type, raw, now);
      await recordAudit(db, {
        action:
          type === 'PASSWORD_RESET'
            ? 'password.reset_sent'
            : 'account.activation_sent',
        entityType: 'User',
        entityId: userId,
        entityLabel: user.displayName,
        // Without an administrator, the person asked for it themselves; an
        // imported account's invitation is sent by the system.
        ...(actor
          ? {}
          : {
              actor: imported
                ? null
                : {
                    id: user.id,
                    displayName: user.displayName,
                    role: user.role,
                  },
            }),
        details: {
          requestedBy: actor
            ? 'administrator'
            : imported
              ? 'user import'
              : 'account owner',
        },
      });
      return { email: user.email };
    });
    if (typeof issued === 'string') return issued;
    return this.deliver(issued.email, type, raw);
  }

  private async replaceActionToken(
    db: Prisma.TransactionClient,
    userId: number,
    type: AccountActionType,
    raw: string,
    now: Date,
  ) {
    await db.accountActionToken.updateMany({
      where: { userId, type, usedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    await db.accountActionToken.create({
      data: {
        userId,
        type,
        tokenHash: actionHash(raw),
        expiresAt: new Date(
          now.getTime() + (type === 'ACCOUNT_ACTIVATION' ? 86400000 : 1800000),
        ),
      },
    });
  }

  async bootstrap(dto: SetupDto) {
    const raw = randomBytes(32).toString('base64url');
    const unavailable = () =>
      new ConflictException(
        'Setup could not be started. Check installation state and details.',
      );
    const email = dto.email.trim().toLowerCase();
    try {
      await this.prisma.$transaction(
        async (db) => {
          await db.$executeRaw`SELECT pg_advisory_xact_lock(783421)`;
          const root = await db.user.findFirst({
            where: { role: 'SUPER_ADMIN' },
          });
          const current = root ? await lockUser(db, root.id) : null;
          if (
            current &&
            (current.activatedAt || current.password || !dto.restart)
          )
            throw unavailable();
          const data = {
            email,
            displayName: dto.displayName.trim(),
            jobTitle: dto.jobTitle.trim(),
          };
          const user = current
            ? await db.user.update({ where: { id: current.id }, data })
            : await db.user.create({ data: { ...data, role: 'SUPER_ADMIN' } });
          await this.replaceActionToken(
            db,
            user.id,
            'ACCOUNT_ACTIVATION',
            raw,
            new Date(),
          );
          if (dto.timezone && validTimezone(dto.timezone))
            await db.systemSettings.upsert({
              where: { id: 1 },
              create: { id: 1, businessTimezone: dto.timezone },
              update: { businessTimezone: dto.timezone },
            });
          await recordAudit(db, {
            action: 'setup.started',
            entityType: 'User',
            entityId: user.id,
            entityLabel: user.displayName,
            actor: null,
            details: { restarted: Boolean(current) },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw unavailable();
      throw error;
    }
    return {
      message: 'Super Admin pending email activation',
      delivery: await this.deliver(email, 'ACCOUNT_ACTIVATION', raw),
    };
  }

  private async deliver(email: string, type: AccountActionType, raw: string) {
    try {
      const link = `${mailConfig().url}/${type === 'ACCOUNT_ACTIVATION' ? 'activate' : 'reset-password'}#token=${raw}`;
      if (type === 'ACCOUNT_ACTIVATION')
        await this.mail.sendAccountActivation(email, link);
      else await this.mail.sendPasswordReset(email, link);
      return 'SENT' as const;
    } catch {
      mailLogger.warn(`Account mail delivery failed (${type})`);
      return 'FAILED' as const;
    }
  }

  async request(email: string, type: AccountActionType) {
    const started = Date.now();
    try {
      const user = await this.prisma.user.findUnique({
        where: { email: email.trim().toLowerCase() },
        select: { id: true },
      });
      if (user) await this.issue(user.id, type);
    } catch {
      mailLogger.warn('Account instructions request could not be completed');
    }
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, 750 - (Date.now() - started))),
    );
    return {
      message:
        type === 'PASSWORD_RESET'
          ? 'If an eligible account exists, password reset instructions have been sent.'
          : generic,
    };
  }

  async linkUsable(raw: string, type: AccountActionType) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(raw)) return { usable: false };
    const token = await this.prisma.accountActionToken.findFirst({
      where: {
        tokenHash: actionHash(raw),
        type,
        usedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        user: { status: 'ACTIVE' },
      },
      select: { id: true },
    });
    return { usable: !!token };
  }

  async consume(raw: string, newPassword: string, type: AccountActionType) {
    assertPassword(newPassword);
    if (!/^[A-Za-z0-9_-]{43}$/.test(raw))
      throw new BadRequestException('Invalid, expired or used link');
    const password = await bcrypt.hash(newPassword, 10);
    const email = await serializable(this.prisma, async (db) => {
      const token = await db.accountActionToken.findUnique({
        where: { tokenHash: actionHash(raw) },
      });
      const invalid = () =>
        new BadRequestException('Invalid, expired or used link');
      if (!token || token.type !== type) throw invalid();
      const user = await lockUser(db, token.userId);
      if (
        !user ||
        isReadOnlyAccount(user) ||
        user.status !== 'ACTIVE' ||
        (type === 'ACCOUNT_ACTIVATION'
          ? !!user.activatedAt || !!user.password
          : !user.activatedAt || !user.password)
      )
        throw invalid();
      // Thrown inside the transaction: the link stays usable.
      assertPasswordPolicy(newPassword, user);
      const now = new Date();
      const consumed = await db.accountActionToken.updateMany({
        where: {
          id: token.id,
          type,
          usedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) throw invalid();
      await db.user.update({
        where: { id: user.id },
        data: {
          password,
          passwordChangeRequired: false,
          lockedAt: null,
          sessionVersion: { increment: 1 },
          ...(type === 'ACCOUNT_ACTIVATION'
            ? { activatedAt: now, emailVerifiedAt: now }
            : {}),
        },
      });
      await db.userSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await db.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await db.accountActionToken.updateMany({
        where: { userId: user.id, usedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      await recordAudit(db, {
        action:
          type === 'ACCOUNT_ACTIVATION'
            ? 'account.activated'
            : 'password.reset_completed',
        entityType: 'User',
        entityId: user.id,
        entityLabel: user.displayName,
        actor: { id: user.id, displayName: user.displayName, role: user.role },
        details: {
          allSessionsSignedOut: true,
          ...(user.lockedAt ? { accountUnlocked: true } : {}),
        },
      });
      return user.email;
    });
    if (type === 'PASSWORD_RESET') await this.passwordChanged(email);
    return { message: 'Password saved. Sign in to continue.' };
  }

  async passwordChanged(email: string) {
    try {
      await this.mail.sendPasswordChanged(email);
    } catch {
      mailLogger.warn('Password changed notice delivery failed');
    }
  }
}
