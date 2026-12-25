import { Injectable } from '@nestjs/common';
import { UserRole } from '../../generated/prisma/client';
import {
  mfaRoleSettings,
  twoStepLockedWhere,
  twoStepMissingWhere,
} from '../auth/mfa/mfa-requirement';
import { PrismaService } from '../prisma/prisma.service';
import { runtimeSettings } from '../settings/runtime-settings';
import {
  lineManagerInactiveWhere,
  noLineManagerWhere,
  notActivatedWhere,
} from '../users/users.service';
import { SystemHealthService } from './system-health.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const UNHEALTHY_WORKER = new Set(['FAILING', 'STUCK', 'LATE']);

type Viewer = { id: number; role: UserRole };

/**
 * What needs an administrator's attention, as counts with somewhere to go.
 * Organization health only: admin roles have no ticket access, so the one
 * ticket-related item is approvals, which they can already act on.
 */
@Injectable()
export class AdminOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly health: SystemHealthService,
  ) {}

  async overview(viewer: Viewer) {
    const superAdmin = viewer.role === 'SUPER_ADMIN';
    const now = new Date();
    const [
      approvals,
      lineManagers,
      accounts,
      mfa,
      teamsWithoutManager,
      unroutable,
      announcement,
      recentChanges,
      system,
    ] = await Promise.all([
      this.approvals(now),
      this.lineManagers(),
      this.accounts(),
      this.mfa(now),
      this.prisma.team.count({
        where: { archivedAt: null, managers: { none: {} } },
      }),
      this.unroutableCategories(),
      this.prisma.announcement.findFirst({
        where: {
          startsAt: { lte: now },
          OR: [{ endsAt: null }, { endsAt: { gt: now } }],
        },
        orderBy: { startsAt: 'desc' },
        select: { id: true, message: true, level: true, endsAt: true },
      }),
      this.prisma.auditEvent.findMany({
        where: superAdmin ? {} : { scope: 'BUSINESS' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 5,
        select: {
          id: true,
          createdAt: true,
          action: true,
          entityType: true,
          entityId: true,
          entityLabel: true,
          actorName: true,
        },
      }),
      superAdmin ? this.system() : Promise.resolve(null),
    ]);
    return {
      checkedAt: now,
      approvals,
      lineManagers,
      accounts,
      mfa,
      teamsWithoutManager,
      unroutableCategories: unroutable,
      announcement,
      recentChanges,
      system,
    };
  }

  private async approvals(now: Date) {
    const escalateBefore = new Date(
      now.getTime() - runtimeSettings().approvalEscalationDays * DAY_MS,
    );
    const [row] = await this.prisma.$queryRaw<
      {
        waiting: bigint;
        oldest: Date | null;
        stuck: bigint;
        waitingForRequester: bigint;
      }[]
    >`
      SELECT count(*) AS waiting,
        min(p."requestedAt") AS oldest,
        count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "TicketApprover" a JOIN "User" u ON u.id = a."userId"
          WHERE a."approvalId" = p.id AND a.decision IS NULL
            AND (u.status <> 'ACTIVE' OR u."activatedAt" IS NULL
              OR (COALESCE(a."clockStartedAt", a."askedAt") <= ${escalateBefore}
                AND NOT EXISTS (SELECT 1 FROM "TicketApprovalQuestion" q
                  WHERE q."approverId" = a.id AND q."answeredAt" IS NULL AND q."closedAt" IS NULL)))
        )) AS stuck,
        count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "TicketApprovalQuestion" q
          WHERE q."approvalId" = p.id AND q."answeredAt" IS NULL AND q."closedAt" IS NULL
        )) AS "waitingForRequester"
      FROM "TicketApproval" p
      WHERE p.state = 'PENDING'`;
    return {
      waiting: Number(row.waiting),
      oldestRequestedAt: row.oldest,
      /** An undecided approver is inactive, or past the escalation time. */
      stuck: Number(row.stuck),
      waitingForRequester: Number(row.waitingForRequester),
    };
  }

  private async lineManagers() {
    const [inactive, none] = await Promise.all([
      this.prisma.user.count({ where: lineManagerInactiveWhere }),
      this.prisma.user.count({ where: noLineManagerWhere }),
    ]);
    return { inactive, none };
  }

  private async accounts() {
    const [notActivated, failedInvitations] = await Promise.all([
      this.prisma.user.count({ where: notActivatedWhere }),
      this.prisma.accountInvitationEmail.count({
        where: {
          status: 'FAILED',
          user: { status: 'ACTIVE', activatedAt: null },
        },
      }),
    ]);
    return { notActivated, failedInvitations };
  }

  /** People required to use two-step sign-in without it set up; lockouts now. */
  private async mfa(now: Date) {
    const settings = await mfaRoleSettings(this.prisma);
    const [notSetUp, locked] = await Promise.all([
      this.prisma.user.count({ where: twoStepMissingWhere(settings) }),
      this.prisma.user.count({ where: twoStepLockedWhere(now) }),
    ]);
    return { notSetUp, locked };
  }

  /**
   * With routing on: active categories no active team covers with a
   * specialty. Their tickets wait in the Unassigned list.
   */
  private async unroutableCategories() {
    const routing = await this.prisma.ticketRoutingConfiguration.findUnique({
      where: { id: 1 },
      select: { enabled: true },
    });
    if (!routing?.enabled) return null;
    const categories = await this.prisma.ticketCategory.findMany({
      where: {
        archivedAt: null,
        specialties: {
          none: {
            specialty: {
              archivedAt: null,
              teams: {
                some: {
                  team: {
                    archivedAt: null,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
    return categories;
  }

  /** Super admin only: the same data as the System health page, in brief. */
  private async system() {
    const report = await this.health.report();
    return {
      workersNeedingAttention: report.workers
        .filter((worker) => UNHEALTHY_WORKER.has(worker.status))
        .map((worker) => ({ label: worker.label, status: worker.status })),
      failedEmails: report.queues.emails.failed,
      backup: {
        alert: report.backup.alert,
        enabled: report.backup.enabled,
        lastSuccessAt: report.backup.lastSuccess?.finishedAt ?? null,
      },
      mail: {
        configured: report.services.mail.configured,
        reachable: report.services.mail.reachable ?? null,
      },
    };
  }
}
