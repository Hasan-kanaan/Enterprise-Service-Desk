import type { ApprovalRule, Prisma } from '../../generated/prisma/client';
import { notify } from '../notifications/notification-events';
import { planApprovers, type ApproverPlan } from './approval-rules';

type Db = Prisma.TransactionClient;

/** A question and its answer, as approvers, the requester and support see it. */
export const questionSelect = {
  orderBy: { id: 'asc' },
  select: {
    id: true,
    question: true,
    askedAt: true,
    answer: true,
    answeredAt: true,
    closedAt: true,
    askedBy: { select: { id: true, displayName: true } },
  },
} as const;

const candidate = {
  select: { id: true, status: true, activatedAt: true },
} as const;

/** Works out who would approve a new ticket from this requester. */
export async function planApproval(
  db: Db,
  rule: ApprovalRule,
  requesterId: number,
): Promise<ApproverPlan> {
  const [links, requester] = await Promise.all([
    db.userLineManager.findMany({
      where: { userId: requesterId },
      orderBy: { id: 'asc' },
      select: { type: true, manager: candidate },
    }),
    db.user.findUniqueOrThrow({
      where: { id: requesterId },
      select: { department: { select: { head: candidate } } },
    }),
  ]);
  return planApprovers(
    rule,
    requesterId,
    {
      primary: links.find((l) => l.type === 'PRIMARY')?.manager ?? null,
      additional: links
        .filter((l) => l.type === 'SECONDARY')
        .map((l) => l.manager),
    },
    requester.department?.head ?? null,
  );
}

/** Stores the plan for a just-created ticket and asks the approvers. */
export async function recordApproval(
  db: Db,
  ticketId: number,
  rule: ApprovalRule,
  plan: ApproverPlan,
  requesterId: number,
  now: Date,
) {
  if (plan.kind === 'skip') {
    await db.ticketApproval.create({
      data: {
        ticketId,
        rule,
        state: 'SKIPPED',
        skipReason: 'NO_APPROVER',
        requestedAt: now,
      },
    });
    return;
  }
  await db.ticketApproval.create({
    data: {
      ticketId,
      rule,
      state: 'PENDING',
      source: plan.source,
      requestedAt: now,
      approvers: {
        create: plan.approvers.map((a) => ({ ...a, askedAt: now })),
      },
    },
  });
  await notify(
    db,
    plan.approvers.map((a) => a.userId),
    { type: 'APPROVAL_REQUESTED', actorUserId: requesterId, ticketId },
  );
}

/** Support moved a ticket into an approval category: approval not requested. */
export async function recordApprovalNotRequested(
  db: Db,
  ticketId: number,
  rule: ApprovalRule,
  actorId: number,
  now: Date,
) {
  await db.ticketApproval.create({
    data: {
      ticketId,
      rule,
      state: 'SKIPPED',
      skipReason: 'MOVED_BY_SUPPORT',
      requestedAt: now,
      recordedById: actorId,
    },
  });
}

/** The requester cancelled while pending: close the round, tell approvers. */
export async function withdrawApproval(
  db: Db,
  ticketId: number,
  actorId: number,
  now: Date,
) {
  const pending = await db.ticketApproval.findFirst({
    where: { ticketId, state: 'PENDING' },
    select: {
      id: true,
      approvers: { select: { userId: true, decision: true } },
    },
  });
  if (!pending) return;
  await db.ticketApproval.update({
    where: { id: pending.id },
    data: { state: 'WITHDRAWN', decidedAt: now },
  });
  await closeOpenQuestions(db, { approvalId: pending.id }, now);
  await notify(
    db,
    pending.approvers.filter((a) => !a.decision).map((a) => a.userId),
    { type: 'APPROVAL_WITHDRAWN', actorUserId: actorId, ticketId },
  );
}

/** Support declined a ticket that had been approved: tell who approved it. */
export async function notifyApproversOfSupportDecline(
  db: Db,
  ticketId: number,
  actorId: number,
) {
  const approved = await db.ticketApproval.findFirst({
    where: { ticketId, state: 'APPROVED' },
    orderBy: { id: 'desc' },
    select: {
      approvers: {
        where: { decision: 'APPROVED' },
        select: { userId: true },
      },
    },
  });
  if (!approved) return;
  await notify(
    db,
    approved.approvers.map((a) => a.userId),
    { type: 'APPROVED_TICKET_DECLINED', actorUserId: actorId, ticketId },
  );
}

/**
 * Closes open questions without an answer: one approver's (they decided, or
 * an admin decided for them), or every one on a request that is no longer
 * pending. The requester then sees "No answer needed anymore" and gets no
 * more reminders.
 */
export async function closeOpenQuestions(
  db: Db,
  scope: { approvalId: number } | { approverId: number },
  now: Date,
) {
  await db.ticketApprovalQuestion.updateMany({
    where: { ...scope, answeredAt: null, closedAt: null },
    data: { closedAt: now },
  });
}
