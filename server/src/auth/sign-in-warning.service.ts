import { Injectable } from '@nestjs/common';
import { recordAudit } from '../audit/audit';
import { isReadOnlyAccount, lockUser } from '../prisma/transactions';
import { PrismaService } from '../prisma/prisma.service';
import { MailProvider, mailLogger } from './mail.provider';

const ONCE_PER_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class SignInWarningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailProvider,
  ) {}

  async warn(userId: number) {
    const email = await this.prisma.$transaction(async (db) => {
      const user = await lockUser(db, userId);
      if (
        !user ||
        isReadOnlyAccount(user) ||
        user.status !== 'ACTIVE' ||
        !user.activatedAt
      )
        return null;
      const recent = await db.auditEvent.findFirst({
        where: {
          action: 'auth.sign_in_warning_sent',
          entityType: 'User',
          entityId: String(userId),
          createdAt: { gt: new Date(Date.now() - ONCE_PER_MS) },
        },
        select: { id: true },
      });
      if (recent) return null;
      await recordAudit(db, {
        action: 'auth.sign_in_warning_sent',
        entityType: 'User',
        entityId: userId,
        entityLabel: user.displayName,
        actor: null,
      });
      return user.email;
    });
    if (!email) return false;
    try {
      await this.mail.sendSignInWarning(email);
    } catch {
      mailLogger.warn('Sign-in warning delivery failed');
    }
    return true;
  }
}
