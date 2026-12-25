import {
  ConflictException,
  ForbiddenException,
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
import {
  notify,
  notifyTeam,
  notifyWatchers,
} from '../notifications/notification-events';
import { TicketRoutingService } from '../tickets/ticket-routing.service';
import { dueTimes } from '../tickets/sla';
import { setEventReason } from '../tickets/ticket-ownership';
import {
  presentSubmission,
  submissionInclude,
} from '../tickets/category-forms';
import { approvalOutcome } from './approval-rules';
import { closeOpenQuestions, questionSelect } from './approval-flow';
import { recordAudit } from '../audit/audit';
import { paged, PageNumbers, pageWindow } from '../common/pagination';

export const OWN_REQUEST_MESSAGE =
  "You can't approve or skip approval on your own request.";
export const OWN_APPROVAL_MESSAGE =
  "You're an approver on this request. Give your own decision from Approvals instead.";

type Actor = { id: number; role: UserRole; sessionVersion?: number };
type Db = Prisma.TransactionClient;

const person = { select: { id: true, displayName: true } } as const;
const openQuestion = { answeredAt: null, closedAt: null } as const;
const PAGE = 50;

const askedSelect = {
  id: true,
  askedAt: true,
  decision: true,
  slot: true,
  questions: { where: openQuestion, select: { id: true }, take: 1 },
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
} satisfies Prisma.TicketApproverSelect;

const askedItem = (
  row: Prisma.TicketApproverGetPayload<{ select: typeof askedSelect }>,
) => ({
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
  /** I asked the requester a question that is still unanswered. */
  waitingForAnswer: row.questions.length > 0,
  ticketStatus: row.approval.ticket.status,
});

const pendingSelect = {
  id: true,
  rule: true,
  source: true,
  requestedAt: true,
  questions: { where: openQuestion, select: { id: true }, take: 1 },
  ticket: {
    select: {
      id: true,
      title: true,
      createdAt: true,
      category: { select: { name: true } },
      requester: person,
    },
  },
  approvers: {
    orderBy: { id: 'asc' },
    select: {
      id: true,
      slot: true,
      askedAt: true,
      decision: true,
      escalatedAt: true,
      user: { select: { id: true, displayName: true, status: true } },
    },
  },
} satisfies Prisma.TicketApprovalSelect;

const pendingItem = (
  row: Prisma.TicketApprovalGetPayload<{ select: typeof pendingSelect }>,
  admin: Actor,
) => ({
  id: row.id,
  ticketId: row.ticket.id,
  title: row.ticket.title,
  category: row.ticket.category.name,
  requester: row.ticket.requester,
  submittedAt: row.ticket.createdAt,
  requestedAt: row.requestedAt,
  rule: row.rule,
  source: row.source,
  /** An approver asked the requester something not yet answered. */
  waitingForRequester: row.questions.length > 0,
  approvers: row.approvers.map((a) => ({
    id: a.id,
    user: { id: a.user.id, displayName: a.user.displayName },
    active: a.user.status === 'ACTIVE',
    slot: a.slot,
    askedAt: a.askedAt,
    decision: a.decision,
    escalatedAt: a.escalatedAt,
  })),
  /** Why this administrator can't act here, if they can't. */
  blocked:
    row.ticket.requester.id === admin.id
      ? ('OWN_REQUEST' as const)
      : row.approvers.some((a) => a.user.id === admin.id)
        ? ('APPROVER' as const)
        : null,
});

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

  async list(
    user: Actor,
    pendingOnly: boolean,
    cursor?: number,
    pages: PageNumbers = {},
  ) {
    const where: Prisma.TicketApproverWhereInput = {
      userId: user.id,
      ...(pendingOnly
        ? { decision: null, approval: { state: 'PENDING' } }
        : {}),
    };
    if (pages.page !== undefined) {
      const { page, pageSize, skip, take } = pageWindow(pages);
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.ticketApprover.count({ where }),
        this.prisma.ticketApprover.findMany({
          where,
          orderBy: { id: 'desc' },
          skip,
          take,
          select: askedSelect,
        }),
      ]);
      return paged(rows.map(askedItem), total, { page, pageSize });
    }
    const rows = await this.prisma.ticketApprover.findMany({
      where: { ...where, ...(cursor ? { id: { lt: cursor } } : {}) },
      orderBy: { id: 'desc' },
      take: PAGE + 1,
      select: askedSelect,
    });
    const items = rows.slice(0, PAGE);
    return {
      items: items.map(askedItem),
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
        skipReason: true,
        skipNote: true,
        recordedBy: person,
        requestedAt: true,
        decidedAt: true,
        questions: questionSelect,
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
            actedBy: person,
            actedReason: true,
            escalatedFrom: { select: { user: person } },
            questions: { where: openQuestion, select: { id: true } },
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
        skipReason: approval.skipReason,
        skipNote: approval.skipNote,
        skippedBy:
          approval.skipReason === 'ADMIN_SKIPPED' ? approval.recordedBy : null,
        questions: approval.questions,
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
          actedBy: a.actedBy,
          actedReason: a.actedReason,
          escalatedFrom: a.escalatedFrom?.user ?? null,
        })),
      },
      canDecide: approval.state === 'PENDING' && mine.decision === null,
      /** Undecided, with no unanswered question of their own. */
      canAsk:
        approval.state === 'PENDING' &&
        mine.decision === null &&
        mine.questions.length === 0,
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
    return serializable(
      this.prisma,
      async (db) => {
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
        if (!approval)
          throw new NotFoundException('Approval request not found');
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
        await closeOpenQuestions(db, { approverId: mine.id }, now);
        const approvers = approval.approvers.map((a) =>
          a.id === mine.id ? { ...a, decision } : a,
        );
        const outcome = approvalOutcome(approval.rule, approvers);
        if (outcome) {
          await db.ticketApproval.update({
            where: { id: approval.id },
            data: { state: outcome, decidedAt: now },
          });
          await closeOpenQuestions(db, { approvalId: approval.id }, now);
          if (outcome === 'APPROVED')
            await this.approve(db, ticketId, user, now, 'APPROVAL_GRANTED');
          else await this.decline(db, ticketId, user, text!, now);
          await notify(
            db,
            approvers.filter((a) => !a.decision).map((a) => a.userId),
            { type: 'APPROVAL_DECIDED', actorUserId: user.id, ticketId },
          );
        }
        return this.project(db, user, ticketId);
      },
      { retry: true },
    );
  }

  /**
   * An undecided approver asks the requester something before deciding.
   * Their reminders and escalation pause until the answer arrives.
   */
  async ask(user: Actor, ticketId: number, question: string) {
    return serializable(
      this.prisma,
      async (db) => {
        await this.lockTicket(db, ticketId);
        await requireActiveActor(db, user);
        const approval = await db.ticketApproval.findFirst({
          where: { ticketId, approvers: { some: { userId: user.id } } },
          orderBy: { id: 'desc' },
          select: {
            id: true,
            state: true,
            ticket: { select: { requesterId: true } },
            approvers: {
              where: { userId: user.id },
              select: {
                id: true,
                decision: true,
                questions: { where: openQuestion, select: { id: true } },
              },
            },
          },
        });
        if (!approval)
          throw new NotFoundException('Approval request not found');
        if (approval.state !== 'PENDING')
          throw new ConflictException(
            'This request has already been decided or withdrawn.',
          );
        const [mine] = approval.approvers;
        if (mine.decision)
          throw new ConflictException('You have already given your decision.');
        if (mine.questions.length)
          throw new ConflictException(
            'You already asked a question. Wait for the answer before asking another.',
          );
        await db.ticketApprovalQuestion.create({
          data: {
            approvalId: approval.id,
            approverId: mine.id,
            askedById: user.id,
            question,
            askedAt: new Date(),
          },
        });
        await notify(db, [approval.ticket.requesterId], {
          type: 'APPROVAL_QUESTION',
          actorUserId: user.id,
          ticketId,
        });
        return this.project(db, user, ticketId);
      },
      { retry: true },
    );
  }

  /**
   * The requester answers. The asking approver's reminder and escalation
   * clock starts again from now, and every undecided approver is told.
   */
  async answer(
    user: Actor,
    ticketId: number,
    questionId: number,
    answer: string,
  ) {
    return serializable(
      this.prisma,
      async (db) => {
        await this.lockTicket(db, ticketId);
        await requireActiveActor(db, user);
        const question = await db.ticketApprovalQuestion.findFirst({
          where: { id: questionId, approval: { ticketId } },
          select: {
            id: true,
            answeredAt: true,
            closedAt: true,
            approverId: true,
            approval: {
              select: {
                state: true,
                ticket: { select: { requesterId: true } },
                approvers: { select: { userId: true, decision: true } },
              },
            },
          },
        });
        if (!question || question.approval.ticket.requesterId !== user.id)
          throw new NotFoundException('Question not found');
        if (question.answeredAt)
          throw new ConflictException('This question was already answered.');
        if (question.closedAt || question.approval.state !== 'PENDING')
          throw new ConflictException('No answer is needed anymore.');
        const now = new Date();
        await db.ticketApprovalQuestion.update({
          where: { id: question.id },
          data: { answer, answeredAt: now, answeredById: user.id },
        });
        await db.ticketApprover.update({
          where: { id: question.approverId },
          data: { clockStartedAt: now, remindersSent: 0, lastRemindedAt: null },
        });
        await notify(
          db,
          question.approval.approvers
            .filter((a) => !a.decision)
            .map((a) => a.userId),
          { type: 'APPROVAL_ANSWERED', actorUserId: user.id, ticketId },
        );
        return { answered: true };
      },
      { retry: true },
    );
  }

  private async lockTicket(db: Db, ticketId: number) {
    const locked = await db.$queryRaw<
      { id: number }[]
    >`SELECT id FROM "Ticket" WHERE id = ${ticketId} FOR UPDATE`;
    if (!locked.length)
      throw new NotFoundException('Approval request not found');
  }

  /**
   * Approved (or skipped by an administrator): routing and the response
   * clock start now, and the chosen team's managers are told.
   */
  private async approve(
    db: Db,
    ticketId: number,
    user: Actor,
    now: Date,
    notice:
      'APPROVAL_GRANTED' | 'APPROVAL_ADMIN_APPROVED' | 'APPROVAL_ADMIN_SKIPPED',
  ) {
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
      include: { affectedRegions: { select: { regionId: true } } },
    });
    const assignedTeamId = await this.routing.assignTeam(
      db,
      ticket.categoryId,
      ticket.allRegions
        ? []
        : ticket.affectedRegions.map(({ regionId }) => regionId),
    );
    await db.ticket.update({
      where: { id: ticketId },
      data: {
        status: 'NEW',
        approvedAt: now,
        assignedTeamId,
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
      type: notice,
      actorUserId: user.id,
      ticketId,
    });
    await notifyTeam(db, assignedTeamId, {
      type: 'TICKET_REACHED_TEAM',
      actorUserId: user.id,
      ticketId,
    });
  }

  /**
   * Requests waiting for approval, oldest first, for administrators to move
   * along. Shows who was asked and since when; never the conversation.
   */
  async pendingForAdmin(
    admin: Actor,
    cursor?: number,
    pages: PageNumbers = {},
  ) {
    const where = { state: 'PENDING' as const };
    if (pages.page !== undefined) {
      const { page, pageSize, skip, take } = pageWindow(pages);
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.ticketApproval.count({ where }),
        this.prisma.ticketApproval.findMany({
          where,
          orderBy: { id: 'asc' },
          skip,
          take,
          select: pendingSelect,
        }),
      ]);
      return paged(
        rows.map((row) => pendingItem(row, admin)),
        total,
        { page, pageSize },
      );
    }
    const rows = await this.prisma.ticketApproval.findMany({
      where: { ...where, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' },
      take: PAGE + 1,
      select: pendingSelect,
    });
    const items = rows.slice(0, PAGE);
    return {
      items: items.map((row) => pendingItem(row, admin)),
      hasMore: rows.length > PAGE,
      nextCursor: rows.length > PAGE ? String(items.at(-1)!.id) : null,
    };
  }

  /**
   * An administrator approves for one undecided approver. Under ALL the
   * other approvers are still needed; otherwise this decides the request.
   */
  async approveOnBehalf(
    admin: Actor,
    ticketId: number,
    approverId: number,
    reason: string,
  ) {
    return serializable(
      this.prisma,
      async (db) => {
        const { approval } = await this.lockForAdmin(db, admin, ticketId);
        const target = approval.approvers.find((a) => a.id === approverId);
        if (!target)
          throw new NotFoundException('That approver is not on this request.');
        if (target.decision)
          throw new ConflictException('That approver has already decided.');
        const now = new Date();
        await db.ticketApprover.update({
          where: { id: target.id },
          data: {
            decision: 'APPROVED',
            decidedAt: now,
            actedById: admin.id,
            actedReason: reason,
          },
        });
        await closeOpenQuestions(db, { approverId: target.id }, now);
        const approvers = approval.approvers.map((a) =>
          a.id === target.id ? { ...a, decision: 'APPROVED' as const } : a,
        );
        const outcome = approvalOutcome(approval.rule, approvers);
        if (outcome === 'APPROVED') {
          await db.ticketApproval.update({
            where: { id: approval.id },
            data: { state: 'APPROVED', decidedAt: now },
          });
          await closeOpenQuestions(db, { approvalId: approval.id }, now);
          await this.approve(
            db,
            ticketId,
            admin,
            now,
            'APPROVAL_ADMIN_APPROVED',
          );
        }
        // The approver they acted for always hears; the others only when the
        // request no longer needs them.
        await notify(
          db,
          outcome
            ? approval.approvers.filter((a) => !a.decision).map((a) => a.userId)
            : [target.userId],
          { type: 'APPROVAL_ADMIN_ACTED', actorUserId: admin.id, ticketId },
        );
        await recordAudit(db, {
          action: 'approval.approved_on_behalf',
          entityType: 'Ticket',
          entityId: ticketId,
          entityLabel: `#${ticketId} ${approval.ticket.title}`,
          details: {
            onBehalfOf: target.user.displayName,
            onBehalfOfId: target.userId,
            reason,
            decided: outcome === 'APPROVED',
          },
        });
        return { decided: outcome === 'APPROVED' };
      },
      { retry: true },
    );
  }

  /** An administrator moves the request on as if no approval were needed. */
  async skipByAdmin(admin: Actor, ticketId: number, reason: string) {
    return serializable(
      this.prisma,
      async (db) => {
        const { approval } = await this.lockForAdmin(db, admin, ticketId);
        const now = new Date();
        await db.ticketApproval.update({
          where: { id: approval.id },
          data: {
            state: 'SKIPPED',
            skipReason: 'ADMIN_SKIPPED',
            skipNote: reason,
            recordedById: admin.id,
            decidedAt: now,
          },
        });
        await closeOpenQuestions(db, { approvalId: approval.id }, now);
        await this.approve(db, ticketId, admin, now, 'APPROVAL_ADMIN_SKIPPED');
        await notify(
          db,
          approval.approvers.filter((a) => !a.decision).map((a) => a.userId),
          { type: 'APPROVAL_ADMIN_ACTED', actorUserId: admin.id, ticketId },
        );
        await recordAudit(db, {
          action: 'approval.skipped',
          entityType: 'Ticket',
          entityId: ticketId,
          entityLabel: `#${ticketId} ${approval.ticket.title}`,
          details: { reason },
        });
        return { decided: true };
      },
      { retry: true },
    );
  }

  /**
   * Same lock as an approver's decision. Refuses the administrator's own
   * request, and requests they were asked to approve themselves.
   */
  private async lockForAdmin(db: Db, admin: Actor, ticketId: number) {
    const locked = await db.$queryRaw<
      { id: number }[]
    >`SELECT id FROM "Ticket" WHERE id = ${ticketId} FOR UPDATE`;
    if (!locked.length)
      throw new NotFoundException('Approval request not found');
    await requireActiveActor(db, admin);
    const approval = await db.ticketApproval.findFirst({
      where: { ticketId },
      orderBy: { id: 'desc' },
      select: {
        id: true,
        rule: true,
        state: true,
        ticket: { select: { title: true, requesterId: true } },
        approvers: {
          select: {
            id: true,
            userId: true,
            decision: true,
            escalatedFromId: true,
            user: { select: { displayName: true } },
          },
        },
      },
    });
    if (!approval) throw new NotFoundException('Approval request not found');
    if (approval.ticket.requesterId === admin.id)
      throw new ForbiddenException(OWN_REQUEST_MESSAGE);
    if (approval.approvers.some((a) => a.userId === admin.id))
      throw new ForbiddenException(OWN_APPROVAL_MESSAGE);
    if (approval.state !== 'PENDING')
      throw new ConflictException(
        'This request has already been decided or withdrawn.',
      );
    return { approval };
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
    await setEventReason(db, reason);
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
