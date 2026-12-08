import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AccountSecurityService } from '../auth/account-security.service';
import {
  NOTIFICATION_EMAIL_BATCH_SIZE,
  NOTIFICATION_EMAIL_LEASE_MS,
  NOTIFICATION_EMAIL_MAX_ATTEMPTS,
  NOTIFICATION_EMAIL_PURGE_BATCH_SIZE,
  NOTIFICATION_EMAIL_RETENTION_MS,
  NOTIFICATION_EMAIL_RETRY_DELAYS_MS,
} from './notification-email.config';

/** Account emails are throttled to one a minute per person; wait that out. */
export const INVITATION_THROTTLE_WAIT_MS = 61 * 1000;

type Outcome = 'sent' | 'skipped' | 'retry' | 'failed' | 'throttled';

/**
 * Sends the activation emails queued by user imports, on the same worker,
 * claim/lease, backoff and retention as notification emails. Rows hold only
 * the account: the activation token is issued at send time.
 */
@Injectable()
export class AccountInvitationEmailService {
  private readonly logger = new Logger(AccountInvitationEmailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountSecurityService,
  ) {}

  async runBatch(now: Date) {
    const ids = await this.claim(now);
    const totals = { sent: 0, skipped: 0, retry: 0, failed: 0, throttled: 0 };
    for (const id of ids) totals[await this.deliver(id, now)]++;
    return { ...totals, claimed: ids.length };
  }

  async purgeFinished(now = new Date()) {
    const cutoff = new Date(now.getTime() - NOTIFICATION_EMAIL_RETENTION_MS);
    let deleted = 0;
    for (;;) {
      const count = await this.prisma.$executeRaw`
        DELETE FROM "AccountInvitationEmail" WHERE id IN (
          SELECT id FROM "AccountInvitationEmail"
          WHERE status <> 'PENDING' AND "createdAt" < ${cutoff}
          LIMIT ${NOTIFICATION_EMAIL_PURGE_BATCH_SIZE})`;
      deleted += count;
      if (count < NOTIFICATION_EMAIL_PURGE_BATCH_SIZE) return deleted;
    }
  }

  private claim(now: Date) {
    return this.prisma.$transaction(async (db) => {
      const rows = await db.$queryRaw<{ id: number }[]>`
        SELECT id FROM "AccountInvitationEmail"
        WHERE status = 'PENDING' AND "nextAttemptAt" <= ${now}
        ORDER BY "nextAttemptAt" ASC, id ASC
        LIMIT ${NOTIFICATION_EMAIL_BATCH_SIZE}
        FOR UPDATE SKIP LOCKED`;
      const ids = rows.map((row) => row.id);
      if (ids.length)
        await db.accountInvitationEmail.updateMany({
          where: { id: { in: ids } },
          data: {
            attempts: { increment: 1 },
            nextAttemptAt: new Date(
              now.getTime() + NOTIFICATION_EMAIL_LEASE_MS,
            ),
          },
        });
      return ids;
    });
  }

  private async deliver(id: number, now: Date): Promise<Outcome> {
    const row = await this.prisma.accountInvitationEmail.findUnique({
      where: { id },
      select: { userId: true, attempts: true, status: true },
    });
    if (!row || row.status !== 'PENDING') return 'skipped';
    let outcome: Awaited<ReturnType<AccountSecurityService['issueInvitation']>>;
    try {
      outcome = await this.accounts.issueInvitation(row.userId);
    } catch (error) {
      // A database conflict or similar: try again like a delivery failure.
      this.logger.warn(
        `Invitation email ${id} could not be issued: ${error instanceof Error ? error.name : 'unknown'}`,
      );
      outcome = 'FAILED';
    }
    if (outcome === 'SENT') {
      await this.finish(id, { status: 'SENT', sentAt: new Date() });
      return 'sent';
    }
    if (outcome === 'INELIGIBLE') {
      // Deactivated, already activated, or given a password another way.
      await this.finish(id, { status: 'SKIPPED' });
      return 'skipped';
    }
    if (outcome === 'THROTTLED') {
      // Someone (an admin's "resend") just sent one: come back after the
      // one-minute throttle. This isn't a failed attempt, so it isn't counted.
      await this.finish(id, {
        attempts: { decrement: 1 },
        nextAttemptAt: new Date(now.getTime() + INVITATION_THROTTLE_WAIT_MS),
      });
      return 'throttled';
    }
    if (row.attempts >= NOTIFICATION_EMAIL_MAX_ATTEMPTS) {
      await this.finish(id, { status: 'FAILED', lastError: 'Delivery failed' });
      this.logger.error(`Invitation email ${id} failed permanently`);
      return 'failed';
    }
    const wait = NOTIFICATION_EMAIL_RETRY_DELAYS_MS[row.attempts - 1];
    await this.finish(id, {
      lastError: 'Delivery failed',
      nextAttemptAt: new Date(
        now.getTime() + Math.max(wait, INVITATION_THROTTLE_WAIT_MS),
      ),
    });
    this.logger.warn(`Invitation email ${id} failed; will retry`);
    return 'retry';
  }

  private finish(
    id: number,
    data: {
      status?: 'SENT' | 'SKIPPED' | 'FAILED';
      sentAt?: Date;
      lastError?: string;
      nextAttemptAt?: Date;
      attempts?: { decrement: number };
    },
  ) {
    return this.prisma.accountInvitationEmail.updateMany({
      where: { id, status: 'PENDING' },
      data,
    });
  }
}
