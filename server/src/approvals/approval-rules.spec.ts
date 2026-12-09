import { approvalOutcome, canApprove, planApprovers } from './approval-rules';

const active = (id: number) => ({
  id,
  status: 'ACTIVE',
  activatedAt: new Date('2026-01-01'),
});
const REQUESTER = 1;

describe('canApprove', () => {
  it('needs an active, verified account that is not the requester', () => {
    expect(canApprove(active(2), REQUESTER)).toBe(true);
    expect(canApprove(active(REQUESTER), REQUESTER)).toBe(false);
    expect(canApprove({ ...active(2), status: 'INACTIVE' }, REQUESTER)).toBe(
      false,
    );
    expect(canApprove({ ...active(2), activatedAt: null }, REQUESTER)).toBe(
      false,
    );
    expect(canApprove(null, REQUESTER)).toBe(false);
  });
});

describe('planApprovers', () => {
  const managers = { primary: active(2), additional: [active(3), active(4)] };

  it('PRIMARY asks only the primary line manager', () => {
    expect(planApprovers('PRIMARY', REQUESTER, managers, active(9))).toEqual({
      kind: 'pending',
      source: 'LINE_MANAGERS',
      approvers: [{ userId: 2, slot: 'PRIMARY' }],
    });
  });

  it('ANY and ALL ask the primary and every additional manager', () => {
    for (const rule of ['ANY', 'ALL'] as const)
      expect(planApprovers(rule, REQUESTER, managers, null)).toEqual({
        kind: 'pending',
        source: 'LINE_MANAGERS',
        approvers: [
          { userId: 2, slot: 'PRIMARY' },
          { userId: 3, slot: 'ADDITIONAL' },
          { userId: 4, slot: 'ADDITIONAL' },
        ],
      });
  });

  it('leaves out inactive managers and the requester', () => {
    const plan = planApprovers(
      'ALL',
      REQUESTER,
      {
        primary: { ...active(2), status: 'INACTIVE' },
        additional: [active(REQUESTER), active(4)],
      },
      null,
    );
    expect(plan).toEqual({
      kind: 'pending',
      source: 'LINE_MANAGERS',
      approvers: [{ userId: 4, slot: 'ADDITIONAL' }],
    });
  });

  it('PRIMARY with no eligible primary falls back to the department head', () => {
    expect(
      planApprovers(
        'PRIMARY',
        REQUESTER,
        { primary: null, additional: [active(3)] },
        active(9),
      ),
    ).toEqual({
      kind: 'pending',
      source: 'DEPARTMENT_HEAD',
      approvers: [{ userId: 9, slot: 'DEPARTMENT_HEAD' }],
    });
  });

  it('skips when nobody is eligible, including a head who is the requester', () => {
    const none = { primary: null, additional: [] };
    expect(planApprovers('ANY', REQUESTER, none, null)).toEqual({
      kind: 'skip',
    });
    expect(planApprovers('ANY', REQUESTER, none, active(REQUESTER))).toEqual({
      kind: 'skip',
    });
  });
});

describe('approvalOutcome', () => {
  const row = (
    id: number,
    decision: 'APPROVED' | 'DECLINED' | null,
    escalatedFromId: number | null = null,
  ) => ({ id, decision, escalatedFromId });

  it('is undecided until someone decides', () => {
    expect(approvalOutcome('PRIMARY', [row(1, null)])).toBeNull();
  });

  it('PRIMARY and ANY: the first approval decides', () => {
    expect(approvalOutcome('PRIMARY', [row(1, 'APPROVED')])).toBe('APPROVED');
    expect(approvalOutcome('ANY', [row(1, null), row(2, 'APPROVED')])).toBe(
      'APPROVED',
    );
  });

  it('any decline ends the request, under every rule', () => {
    for (const rule of ['PRIMARY', 'ANY', 'ALL'] as const)
      expect(
        approvalOutcome(rule, [row(1, 'APPROVED'), row(2, 'DECLINED')]),
      ).toBe('DECLINED');
  });

  it('ALL waits for every original approver', () => {
    expect(
      approvalOutcome('ALL', [row(1, 'APPROVED'), row(2, null)]),
    ).toBeNull();
    expect(
      approvalOutcome('ALL', [row(1, 'APPROVED'), row(2, 'APPROVED')]),
    ).toBe('APPROVED');
  });

  it('ALL: an escalated approval counts for the original approver', () => {
    expect(
      approvalOutcome('ALL', [
        row(1, 'APPROVED'),
        row(2, null),
        row(3, null, 2),
        row(4, 'APPROVED', 3),
      ]),
    ).toBe('APPROVED');
    expect(
      approvalOutcome('ALL', [
        row(1, null),
        row(2, 'APPROVED'),
        row(3, null, 1),
      ]),
    ).toBeNull();
  });
});
