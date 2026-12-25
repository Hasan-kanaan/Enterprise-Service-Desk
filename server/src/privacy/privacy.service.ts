import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { cleanName } from '../common/input/text-rules';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { recordAudit } from '../audit/audit';
import { RETENTION_DAYS } from '../backup/backup-store';
import { MfaService } from '../auth/mfa/mfa.service';
import { geminiConfigured } from '../monitoring/service-checks';
import { PrismaService } from '../prisma/prisma.service';
import {
  lockChangeableUser,
  requireActiveActor,
  serializable,
} from '../prisma/transactions';
import { runtimeSettings } from '../settings/runtime-settings';
import { AttachmentStorage } from '../tickets/attachment-storage';
import { FEATURE_KEYS } from '../settings/system-settings.service';
import { formerUserId, formerUserName, realPersonWhere } from './anonymize';
import { eraseUser, handoverWork, personOnHold } from './erasure';
import { RetentionService } from './retention.service';
import {
  eventual,
  FIXED_CLEANUP,
  planChange,
  RetentionPeriods,
  RETENTION_MINIMUMS,
  SHORTENING_DELAY_MS,
} from './retention-settings';

export type PrivacyActor = {
  sub: number;
  sid?: string;
  role: UserRole;
  displayName: string;
  email: string;
  sessionVersion: number;
};
const actorOf = (actor: PrivacyActor) => ({
  id: actor.sub,
  role: actor.role,
  sessionVersion: actor.sessionVersion,
});

const holdView = {
  id: true,
  reason: true,
  placedAt: true,
  releasedAt: true,
  releaseReason: true,
  ticket: { select: { id: true, title: true, anonymizedAt: true } },
  user: { select: { id: true, displayName: true, erasedAt: true } },
  placedBy: { select: { id: true, displayName: true } },
  releasedBy: { select: { id: true, displayName: true } },
} satisfies Prisma.LegalHoldSelect;

@Injectable()
export class PrivacyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly retention: RetentionService,
    private readonly mfa: MfaService,
    private readonly storage: AttachmentStorage,
  ) {}

  // ---- Retention settings (super admin changes; admins read) ----

  async retentionSettings() {
    const { periods, pending, lastRunAt, updatedAt } =
      await this.retention.periods();
    return {
      periods,
      pending,
      minimums: RETENTION_MINIMUMS,
      fixed: FIXED_CLEANUP,
      shorteningDelayDays: SHORTENING_DELAY_MS / 86_400_000,
      lastRunAt,
      updatedAt,
    };
  }

  /**
   * What the requested periods would remove: on the day a shorter period
   * takes effect (7 days from now) or today for a longer one.
   */
  async preview(requested: Partial<RetentionPeriods>) {
    const { periods, pending } = await this.retention.periods();
    const now = new Date();
    const plan = planChange(periods, pending, requested, now);
    const target = eventual(plan.periods, plan.pending);
    const changesLater = Object.keys(plan.pending).length > 0;
    const on = changesLater
      ? new Date(now.getTime() + SHORTENING_DELAY_MS)
      : now;
    return this.retention.preview(target, on);
  }

  async updateRetention(
    actor: PrivacyActor,
    requested: Partial<RetentionPeriods>,
  ) {
    await this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actorOf(actor));
      await db.$queryRaw`SELECT id FROM "RetentionSettings" WHERE id = 1 FOR UPDATE`;
      const { periods, pending } = await this.retention.periods();
      const plan = planChange(periods, pending, requested, new Date());
      await db.retentionSettings.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          ...plan.periods,
          pending: plan.pending,
          updatedById: actor.sub,
        },
        update: {
          ...plan.periods,
          pending: plan.pending,
          updatedById: actor.sub,
        },
      });
      await recordAudit(db, {
        action: 'retention.settings_updated',
        entityType: 'Retention',
        entityLabel: 'Retention periods',
        before: { ...periods, pending },
        after: { ...plan.periods, pending: plan.pending },
      });
    });
    return this.retentionSettings();
  }

  // ---- Legal holds (super admin) ----

  holds(includeReleased: boolean) {
    return this.prisma.legalHold.findMany({
      where: includeReleased ? {} : { releasedAt: null },
      orderBy: { id: 'desc' },
      take: 200,
      select: holdView,
    });
  }

  async placeHold(
    actor: PrivacyActor,
    body: { ticketId?: number; userId?: number; reason: string },
  ) {
    const reason = body.reason.trim();
    if (reason.length < 10)
      throw new BadRequestException('Give a reason of at least 10 characters');
    if (Boolean(body.ticketId) === Boolean(body.userId))
      throw new BadRequestException('Choose a ticket or a person');
    try {
      return await this.prisma.$transaction(async (db) => {
        await requireActiveActor(db, actorOf(actor));
        let label: string;
        if (body.ticketId) {
          const ticket = await db.ticket.findUnique({
            where: { id: body.ticketId },
            select: { id: true },
          });
          if (!ticket) throw new NotFoundException('Ticket not found');
          label = `Ticket #${ticket.id}`;
        } else {
          const user = await db.user.findFirst({
            where: { id: body.userId, ...realPersonWhere },
            select: { displayName: true },
          });
          if (!user) throw new NotFoundException('Person not found');
          label = user.displayName;
        }
        const hold = await db.legalHold.create({
          data: {
            ticketId: body.ticketId ?? null,
            userId: body.userId ?? null,
            reason,
            placedById: actor.sub,
          },
          select: holdView,
        });
        await recordAudit(db, {
          action: 'legal_hold.placed',
          entityType: 'LegalHold',
          entityId: hold.id,
          entityLabel: label,
          details: {
            reason,
            ...(body.ticketId ? { ticketId: body.ticketId } : {}),
            ...(body.userId ? { userId: body.userId } : {}),
          },
        });
        return hold;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException('This is already on legal hold');
      throw error;
    }
  }

  async releaseHold(actor: PrivacyActor, id: number, reason: string) {
    const text = reason.trim();
    if (text.length < 10)
      throw new BadRequestException('Give a reason of at least 10 characters');
    return this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actorOf(actor));
      const hold = await db.legalHold.findUnique({
        where: { id },
        select: holdView,
      });
      if (!hold) throw new NotFoundException('Legal hold not found');
      if (hold.releasedAt)
        throw new ConflictException('This hold was already released');
      const released = await db.legalHold.update({
        where: { id },
        data: {
          releasedAt: new Date(),
          releasedById: actor.sub,
          releaseReason: text,
        },
        select: holdView,
      });
      await recordAudit(db, {
        action: 'legal_hold.released',
        entityType: 'LegalHold',
        entityId: id,
        entityLabel: hold.ticket
          ? `Ticket #${hold.ticket.id}`
          : (hold.user?.displayName ?? `Hold #${id}`),
        details: { reason: text },
      });
      return released;
    });
  }

  // ---- Erasure (super admin) ----

  /** What stands in the way of erasing this person. */
  async erasureCheck(userId: number) {
    return this.prisma.$transaction(async (db) => {
      const user = await db.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          displayName: true,
          role: true,
          status: true,
          erasedAt: true,
        },
      });
      if (!user) throw new NotFoundException('User not found');
      const handover = await handoverWork(db, userId);
      return {
        user,
        onHold: await personOnHold(db, userId),
        ...handover,
      };
    });
  }

  /**
   * Erases one person for a formal request. Needs a reason, a fresh code
   * from the super admin's authenticator and the person's name typed in.
   */
  async erase(
    actor: PrivacyActor,
    userId: number,
    body: { reason: string; code: string; confirmName: string },
  ) {
    const reason = body.reason.trim();
    if (reason.length < 10)
      throw new BadRequestException('Give a reason of at least 10 characters');
    if (userId === actor.sub)
      throw new ForbiddenException('You cannot erase your own account');
    const outcome = await serializable(this.prisma, async (db) => {
      const self = await requireActiveActor(db, actorOf(actor));
      await lockChangeableUser(db, userId);
      const user = await db.user.findFirst({
        where: { id: userId, ...realPersonWhere },
        select: { id: true, displayName: true, role: true },
      });
      if (!user) throw new NotFoundException('User not found');
      if (user.role === 'SUPER_ADMIN')
        throw new ForbiddenException(
          'The super admin cannot be erased. Transfer ownership first.',
        );
      if (cleanName(body.confirmName) !== cleanName(user.displayName))
        throw new BadRequestException(
          `Type ${user.displayName} exactly to confirm`,
        );
      if (await personOnHold(db, userId))
        throw new ConflictException(
          'This person is on legal hold. Release the hold first.',
        );
      const handover = await handoverWork(db, userId);
      if (handover.blocked)
        throw new ConflictException({
          message: 'Hand over this person’s work before erasing them.',
          work: handover.work,
        });
      const check = await this.mfa.verifyForAction(
        db,
        self,
        body.code,
        'erase an account',
      );
      if (!check.ok) return { done: false as const, failed: check };
      const placeholder = await formerUserId(db);
      const result = await eraseUser(db, userId, placeholder, new Date());
      await recordAudit(db, {
        action: 'user.erased',
        entityType: 'User',
        entityId: userId,
        entityLabel: formerUserName(userId),
        details: {
          reason,
          anonymizedTickets: result.anonymizedTickets,
          auditRowsRedacted: result.auditRowsRedacted,
        },
      });
      return { done: true as const, result };
    });
    if (!outcome.done) {
      await this.mfa.afterFailure(actor.email, outcome.failed);
      throw this.mfa.failure(outcome.failed);
    }
    for (const key of outcome.result.exportFiles)
      await this.storage.remove(key).catch(() => undefined);
    await this.retention.purgeFiles({ filesDeleted: 0, fileFailures: 0 });
    return {
      message: `The account is erased. It shows as ${formerUserName(userId)} from now on.`,
      anonymizedTickets: outcome.result.anonymizedTickets,
    };
  }

  // ---- The public privacy page ----

  async publicNotice() {
    const settings = runtimeSettings();
    const { periods } = await this.retention.periods();
    const ai = FEATURE_KEYS.some((key) => settings[key]) && geminiConfigured();
    return {
      contact: {
        name: settings.privacyContactName,
        email: settings.privacyContactEmail,
      },
      retention: {
        anonymizeAfterDays: periods.anonymizeAfterDays,
        deleteAnonymizedAfterDays: periods.deleteAnonymizedAfterDays,
        attachmentDays: periods.attachmentDays,
        auditSecurityDays: periods.auditSecurityDays,
        auditBusinessDays: periods.auditBusinessDays,
        autoEraseInactiveAfterDays: periods.autoEraseInactiveAfterDays,
        assistantConversationDays: periods.assistantConversationDays,
        ...FIXED_CLEANUP,
      },
      services: {
        cloudStorage: (process.env.STORAGE_PROVIDER ?? 'local') === 'gcs',
        cloudBackups: Boolean(process.env.BACKUP_GCS_BUCKET?.trim()),
        ai,
        email: Boolean(process.env.SMTP_HOST?.trim()),
      },
      backups: {
        dailyDays: RETENTION_DAYS.DAILY,
        weeklyDays: RETENTION_DAYS.WEEKLY,
      },
    };
  }
}
