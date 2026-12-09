import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type ApproverDecision,
  type UserRole,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor, serializable } from '../prisma/transactions';
import { notify, notifyWatchers } from '../notifications/notification-events';
import { TicketRoutingService } from '../tickets/ticket-routing.service';
import { dueTimes } from '../tickets/sla';
import {
  presentSubmission,
  submissionInclude,
} from '../tickets/category-forms';
import { approvalOutcome } from './approval-rules';

type Actor = { id: number; role: UserRole; sessionVersion?: number };
type Db = Prisma.TransactionClient;

const person = { select: { id: true, displayName: true } } as const;
const PAGE = 50;

/**
 * What approvers see and do. Access comes only from being asked to approve a
 * ticket (a TicketApprover row), never from role, so admin accounts can
 * approve while administration still grants no ticket access. Approvers see
 * the request as submitted, never the conversation, notes or support work.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: TicketRoutingService,
  ) {}

  /** Requests waiting for this person's decision, and whether they were ever asked. */
  async summary(user: Actor) {
    const [pending, asked] = await Promise.all([
      this.prisma.ticketApprover.count({
        where: {
          userId: user.id,
          decision: null,
          approval: { state: 'PENDING' },
        },
      }),
      this.prisma.ticketApprover.findFirst({
        where: { userId: user.id },
        select: { id: true },
      }),
    ]);
    return { pending, asked: asked !== null };
  }

  async list(user: Actor, pendingOnly: boolean, cursor?: number) {
    const rows = await this.prisma.ticketApprover.findMany({
      where: {
        userId: user.id,
        ...(pendingOnly
          ? { decision: null, approval: { state: 'PENDING' } }
          : {}),
        ...(cursor ? { id: { lt: cursor } } : {}),
      },
      orderBy: { id: 'desc' },
      take: PAGE + 1,
      select: {
        id: true,
        askedAt: true,
        decision: true,
        slot: true,
        approval: {
          select: {
            state: true,
            ticket: {
              select: {
                id: true,
                title: true,
                status: true,
                createdAt: true,
                category: { select: { name: true } },
                requester: person,
              },
            },
          },
        },
      },
    });
    const items = rows.slice(0, PAGE);
    return {
      items: items.map((row) => ({
        id: row.id,
        ticketId: row.approval.ticket.id,
        title: row.approval.ticket.title,
        category: row.approval.ticket.category.name,
        requester: row.approval.ticket.requester,
        submittedAt: row.approval.ticket.createdAt,
        askedAt: row.askedAt,
        slot: row.slot,
        state: row.approval.state,
        myDecision: row.decision,
        ticketStatus: row.approval.ticket.status,
      })),
      hasMore: rows.length > PAGE,
      nextCursor: rows.length > PAGE ? String(items.at(-1)!.id) : null,
    };
  }

  detail(user: Actor, ticketId: number) {
    return this.prisma.$transaction((db) => this.project(db, user, ticketId), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  private async project(db: Db, user: Actor, ticketId: number) {
    const approval = await db.ticketApproval.findFirst({
      where: { ticketId, approvers: { some: { userId: user.id } } },
      orderBy: { id: 'desc' },
      select: {
        rule: true,
        state: true,
        source: true,
        requestedAt: true,
        decidedAt: true,
        approvers: {
          orderBy: { id: 'asc' },
          select: {
            id: true,
            slot: true,
            askedAt: true,
            decision: true,
            decidedAt: true,
            comment: true,
            user: person,
            escalatedFrom: { select: { user: person } },
          },
        },
      },
    });
    if (!approval) throw new NotFoundException('Approval request not found');
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
      select: {
        id: true,
        title: true,
        description: true,
        status: true,
        createdAt: true,
        allRegions: true,
        allDepartments: true,
        category: { select: { id: true, name: true } },
        requester: {
          select: {
            id: true,
            displayName: true,
            jobTitle: true,
            department: { select: { name: true } },
          },
        },
        affectedRegions: { select: { region: { select: { name: true } } } },
        affectedDepartments: {
          select: { department: { select: { name: true } } },
        },
        // Only files attached to the request itself before the decision
        // (pending requests can't be changed, so these are the submitted ones).
        attachments: {
          where: {
            deletedAt: null,
            ...(approval.decidedAt
              ? { createdAt: { lte: approval.decidedAt } }
              : {}),
          },
          orderBy: { id: 'asc' },
          select: {
            id: true,
            filename: true,
            contentType: true,
            byteSize: true,
          },
        },
      },
    });
    const form = await db.ticketFormSubmission.findFirst({
      where: { ticketId, supersededAt: null },
      include: submissionInclude,
    });
    const mine = approval.approvers.find((a) => a.user.id === user.id)!;
    return {
      ticket: {
        id: ticket.id,
        title: ticket.title,
        description: ticket.description,
        status: ticket.status,
        submittedAt: ticket.createdAt,
        category: ticket.category,
        requester: {
          id: ticket.requester.id,
          displayName: ticket.requester.displayName,
          jobTitle: ticket.requester.jobTitle,
          department: ticket.requester.department?.name ?? null,
        },
        regions: ticket.allRegions
          ? 'ALL'
          : ticket.affectedRegions.map((r) => r.region.name),
        departments: ticket.allDepartments
          ? 'ALL'
          : ticket.affectedDepartments.map((d) => d.department.name),
        attachments: ticket.attachments,
        form: form ? presentSubmission(form) : null,
      },
      approval: {
        rule: approval.rule,
        state: approval.state,
        source: approval.source,
        requestedAt: approval.requestedAt,
        decidedAt: approval.decidedAt,
        approvers: approval.approvers.map((a) => ({
          id: a.id,
          user: a.user,
          slot: a.slot,
          askedAt: a.askedAt,
          decision: a.decision,
          decidedAt: a.decidedAt,
          comment: a.comment,
          escalatedFrom: a.escalatedFrom?.user ?? null,
        })),
      },
      canDecide: approval.state === 'PENDING' && mine.decision === null,
    };
  }

  /**
   * One approver's decision. Locks the ticket first, so two approvers
   * deciding at once are taken one after the other; a decided, withdrawn or
   * already answered request gets 409.
   */
  async decide(
    user: Actor,
    ticketId: number,
    decision: ApproverDecision,
    text: string | undefined,
  ) {
    return serializable(this.prisma, async (db) => {
      const locked = await db.$queryRaw<
        { id: number }[]
      >`SELECT id FROM "Ticket" WHERE id = ${ticketId} FOR UPDATE`;
      if (!locked.length)
        throw new NotFoundException('Approval request not found');
      await requireActiveActor(db, user);
      const approval = await db.ticketApproval.findFirst({
        where: { ticketId, approvers: { some: { userId: user.id } } },
        orderBy: { id: 'desc' },
        select: {
          id: true,
          rule: true,
          state: true,
          approvers: {
            select: {
              id: true,
              userId: true,
              decision: true,
              escalatedFromId: true,
            },
          },
        },
      });
      if (!approval) throw new NotFoundException('Approval request not found');
      if (approval.state !== 'PENDING')
        throw new ConflictException(
          'This request has already been decided or withdrawn.',
        );
      const mine = approval.approvers.find((a) => a.userId === user.id)!;
      if (mine.decision)
        throw new ConflictException('You have already given your decision.');
      const now = new Date();
      await db.ticketApprover.update({
        where: { id: mine.id },
        data: { decision, decidedAt: now, comment: text || null },
      });
      const approvers = approval.approvers.map((a) =>
        a.id === mine.id ? { ...a, decision } : a,
      );
      const outcome = approvalOutcome(approval.rule, approvers);
      if (outcome) {
        await db.ticketApproval.update({
          where: { id: approval.id },
          data: { state: outcome, decidedAt: now },
        });
        if (outcome === 'APPROVED') await this.approve(db, ticketId, user, now);
        else await this.decline(db, ticketId, user, text!, now);
        await notify(
          db,
          approvers.filter((a) => !a.decision).map((a) => a.userId),
          { type: 'APPROVAL_DECIDED', actorUserId: user.id, ticketId },
        );
      }
      return this.project(db, user, ticketId);
    });
  }

  /** Approved: routing and the response clock start now. */
  private async approve(db: Db, ticketId: number, user: Actor, now: Date) {
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
    });
    const assignedManagerId = await this.routing.assignManager(
      db,
      ticket.categoryId,
    );
    await db.ticket.update({
      where: { id: ticketId },
      data: {
        status: 'NEW',
        approvedAt: now,
        assignedManagerId,
        ...dueTimes({
          ...ticket,
          approvedAt: now,
          firstRespondedAt: null,
          resolutionClockStartedAt: now,
          slaPausedMinutes: 0,
        }),
      },
    });
    await notify(db, [ticket.requesterId], {
      type: 'APPROVAL_GRANTED',
      actorUserId: user.id,
      ticketId,
    });
  }

  /** Declined at approval: final, like a support decline (text only). */
  private async decline(
    db: Db,
    ticketId: number,
    user: Actor,
    reason: string,
    now: Date,
  ) {
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
      select: {
        requesterId: true,
        workCycles: {
          orderBy: { sequenceNumber: 'desc' },
          take: 1,
          select: { id: true },
        },
      },
    });
    await db.ticketWorkCycle.update({
      where: { id: ticket.workCycles[0].id },
      data: {
        outcome: 'DECLINED',
        endedAt: now,
        endedById: user.id,
        declineSource: 'APPROVER',
        declineReason: reason,
        ownershipSnapshotBasis: 'END_OF_WORK',
        ownershipCapturedAt: now,
      },
    });
    await db.ticket.update({
      where: { id: ticketId },
      data: { status: 'DECLINED' },
    });
    await notify(db, [ticket.requesterId], {
      type: 'TICKET_DECLINED',
      actorUserId: user.id,
      ticketId,
    });
    await notifyWatchers(db, {
      type: 'TICKET_DECLINED',
      actorUserId: user.id,
      ticketId,
      requesterId: ticket.requesterId,
    });
  }
}
