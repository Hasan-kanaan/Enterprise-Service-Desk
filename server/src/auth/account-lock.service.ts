import { ForbiddenException, Injectable } from '@nestjs/common';
import { recordAudit } from '../audit/audit';
import {
  assertChangeableAccount,
  isReadOnlyAccount,
  lockUser,
  requireActiveActor,
  serializable,
} from '../prisma/transactions';
import { PrismaService } from '../prisma/prisma.service';
import type { UserRole } from '../../generated/prisma/client';
import { manageableAccountRoles } from './account-security.service';
import { MailProvider, mailLogger } from './mail.provider';

export const ACCOUNT_LOCKED_MESSAGE =
  'Too many wrong passwords, so this account is locked. Choose "Forgot password?" to unlock it, or ask an administrator.';

export class AccountLockedException extends ForbiddenException {
  constructor() {
    super(ACCOUNT_LOCKED_MESSAGE);
  }
}

@Injectable()
export class AccountLockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailProvider,
  ) {}

  async lock(userId: number, attempts: number) {
    const email = await serializable(
      this.prisma,
      async (db) => {
        const user = await lockUser(db, userId);
        if (
          !user ||
          isReadOnlyAccount(user) ||
          user.status !== 'ACTIVE' ||
          !user.activatedAt ||
          user.lockedAt
        )
          return null;
        await db.user.update({
          where: { id: userId },
          data: { lockedAt: new Date() },
        });
        await recordAudit(db, {
          action: 'account.locked',
          entityType: 'User',
          entityId: userId,
          entityLabel: user.displayName,
          actor: null,
          details: { wrongPasswords: attempts },
        });
        return user.email;
      },
      { retry: true },
    );
    if (!email) return false;
    try {
      await this.mail.sendAccountLocked(email);
    } catch {
      mailLogger.warn('Account locked notice delivery failed');
    }
    return true;
  }

  async unlock(
    userId: number,
    actor: { id: number; role: UserRole; sessionVersion: number },
  ) {
    return serializable(this.prisma, async (db) => {
      for (const id of [...new Set([actor.id, userId])].sort((a, b) => a - b))
        await lockUser(db, id);
      await requireActiveActor(db, actor);
      const user = assertChangeableAccount(
        await db.user.findUnique({ where: { id: userId } }),
      );
      if (!user || !manageableAccountRoles(actor.role).includes(user.role))
        throw new ForbiddenException('No account management authority');
      if (!user.lockedAt) return { unlocked: false };
      await db.user.update({
        where: { id: userId },
        data: { lockedAt: null },
      });
      await recordAudit(db, {
        action: 'account.unlocked',
        entityType: 'User',
        entityId: userId,
        entityLabel: user.displayName,
        details: { by: 'administrator' },
      });
      return { unlocked: true };
    });
  }
}
