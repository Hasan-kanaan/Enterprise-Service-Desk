import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import type { UserRole } from '../../generated/prisma/client';
import { recordAudit } from '../audit/audit';
import { PrismaService } from '../prisma/prisma.service';
import {
  lockChangeableUser,
  requireActiveActor,
  serializable,
} from '../prisma/transactions';
import { MailProvider } from './mail.provider';
import { MfaService } from './mfa/mfa.service';
import { swapSuperAdmin } from './ownership';
import {
  ownershipNoticeEmail,
  type OwnershipNotice,
} from './security-email.templates';

type Actor = {
  sub: number;
  sid: string;
  role: UserRole;
  displayName: string;
  email: string;
  sessionVersion: number;
};

const logger = new Logger('Ownership');

/**
 * The super admin hands the role to an active admin who has two-step
 * sign-in. Their password and a fresh code are both required.
 */
@Injectable()
export class OwnershipService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mfa: MfaService,
    private readonly mail: MailProvider,
  ) {}

  async transfer(
    actor: Actor,
    targetId: number,
    password: string,
    code: string,
  ) {
    if (targetId === actor.sub)
      throw new BadRequestException('You are already the super admin');
    const outcome = await serializable(this.prisma, async (db) => {
      const user = await requireActiveActor(db, {
        id: actor.sub,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
      });
      await lockChangeableUser(db, targetId);
      const target = await db.user.findUnique({
        where: { id: targetId },
        select: {
          id: true,
          displayName: true,
          email: true,
          role: true,
          status: true,
          activatedAt: true,
          mfa: { select: { confirmedAt: true } },
        },
      });
      if (!target) throw new NotFoundException('User not found');
      if (
        target.role !== 'ADMIN' ||
        target.status !== 'ACTIVE' ||
        !target.activatedAt
      )
        throw new ConflictException(
          'Ownership can only go to an active admin account',
        );
      if (!target.mfa?.confirmedAt)
        throw new ConflictException(
          `${target.displayName} must set up two-step sign-in first`,
        );
      if (!user.password || !(await bcrypt.compare(password, user.password)))
        throw new BadRequestException('Your password is not correct');
      const check = await this.mfa.verifyForAction(
        db,
        user,
        code,
        'transfer ownership',
      );
      if (!check.ok) return { done: false as const, failed: check };
      await swapSuperAdmin(db, {
        fromId: user.id,
        toId: target.id,
        keepSessionId: actor.sid,
      });
      await recordAudit(db, {
        action: 'account.ownership_transferred',
        entityType: 'User',
        entityId: target.id,
        entityLabel: target.displayName,
        details: {
          from: user.displayName,
          fromId: user.id,
          to: target.displayName,
          toId: target.id,
        },
      });
      return {
        done: true as const,
        target: { email: target.email, displayName: target.displayName },
        self: { email: user.email, displayName: user.displayName },
      };
    });
    if (!outcome.done) {
      await this.mfa.afterFailure(actor.email, outcome.failed);
      throw this.mfa.failure(outcome.failed);
    }
    await this.notify(outcome.target.email, {
      kind: 'received',
      other: outcome.self.displayName,
    });
    await this.notify(outcome.self.email, {
      kind: 'handed-over',
      other: outcome.target.displayName,
    });
    return {
      message: `${outcome.target.displayName} is now the super admin. You are now an admin.`,
    };
  }

  private async notify(email: string, notice: OwnershipNotice) {
    try {
      const { subject, text, html } = ownershipNoticeEmail(notice);
      await this.mail.sendNotification(email, subject, { text, html });
    } catch {
      logger.warn(`Ownership notice (${notice.kind}) not delivered`);
    }
  }
}
