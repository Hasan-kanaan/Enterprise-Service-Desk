import type {
  ApprovalRule,
  ApproverDecision,
  ApproverSlot,
  ApproverSource,
} from '../../generated/prisma/client';

/** Someone who could be asked to approve. */
export type ApproverCandidate = {
  id: number;
  status: string;
  activatedAt: Date | null;
};

export type ApproverPlan =
  | { kind: 'pending'; source: ApproverSource; approvers: PlannedApprover[] }
  | { kind: 'skip' };
export type PlannedApprover = { userId: number; slot: ApproverSlot };

/** Active, verified, and never the requester. Admin accounts may approve. */
export function canApprove(
  person: ApproverCandidate | null | undefined,
  requesterId: number,
): person is ApproverCandidate {
  return (
    !!person &&
    person.id !== requesterId &&
    person.status === 'ACTIVE' &&
    person.activatedAt !== null
  );
}

/**
 * Who approves a ticket, fixed at submission. PRIMARY asks the primary line
 * manager; ANY and ALL ask the primary and every additional line manager.
 * With nobody eligible the department head approves; with no head either,
 * approval is skipped (and the caller records why).
 */
export function planApprovers(
  rule: ApprovalRule,
  requesterId: number,
  lineManagers: {
    primary: ApproverCandidate | null;
    additional: ApproverCandidate[];
  },
  departmentHead: ApproverCandidate | null,
): ApproverPlan {
  const approvers: PlannedApprover[] = [];
  if (canApprove(lineManagers.primary, requesterId))
    approvers.push({ userId: lineManagers.primary.id, slot: 'PRIMARY' });
  if (rule !== 'PRIMARY')
    for (const person of lineManagers.additional)
      if (
        canApprove(person, requesterId) &&
        !approvers.some((a) => a.userId === person.id)
      )
        approvers.push({ userId: person.id, slot: 'ADDITIONAL' });
  if (approvers.length)
    return { kind: 'pending', source: 'LINE_MANAGERS', approvers };
  if (canApprove(departmentHead, requesterId))
    return {
      kind: 'pending',
      source: 'DEPARTMENT_HEAD',
      approvers: [{ userId: departmentHead.id, slot: 'DEPARTMENT_HEAD' }],
    };
  return { kind: 'skip' };
}

export type ApproverState = {
  id: number;
  escalatedFromId: number | null;
  decision: ApproverDecision | null;
};

/**
 * Whether a round is decided. Any decline ends it. PRIMARY and ANY: the first
 * approval is enough (decisions are taken one at a time, so the first one
 * wins). ALL: every originally asked approver must be covered, by their own
 * approval or by someone their request was escalated to.
 */
export function approvalOutcome(
  rule: ApprovalRule,
  approvers: ApproverState[],
): 'APPROVED' | 'DECLINED' | null {
  if (approvers.some((a) => a.decision === 'DECLINED')) return 'DECLINED';
  if (rule !== 'ALL')
    return approvers.some((a) => a.decision === 'APPROVED') ? 'APPROVED' : null;
  const byId = new Map(approvers.map((a) => [a.id, a]));
  const rootOf = (approver: ApproverState) => {
    let current = approver;
    const seen = new Set<number>();
    while (current.escalatedFromId !== null && !seen.has(current.id)) {
      seen.add(current.id);
      const parent = byId.get(current.escalatedFromId);
      if (!parent) break;
      current = parent;
    }
    return current.id;
  };
  const covered = new Set(
    approvers.filter((a) => a.decision === 'APPROVED').map(rootOf),
  );
  const originals = approvers.filter((a) => a.escalatedFromId === null);
  return originals.length > 0 && originals.every((a) => covered.has(a.id))
    ? 'APPROVED'
    : null;
}
