import { ConflictException, ForbiddenException } from '@nestjs/common';
import { TicketStatus, UserRole } from '../../generated/prisma/client';
import {
  TicketAuthorizationService,
  TicketAuthorizationSubject,
} from './ticket-authorization.service';
import { mapCycle } from './ticket-response.mapper';

describe('Lifecycle policies', () => {
  const policy = new TicketAuthorizationService();
  const ticket: TicketAuthorizationSubject = {
    requesterId: 1,
    assignedAgentId: 3,
    assignedTeamId: 4,
    assignedTeam: { managers: [{ managerId: 2 }] },
    workCycles: [{ subtasks: [] }],
    mergedIntoId: null,
    status: 'RESOLVED',
  };
  it.each(['RESOLVED', 'CLOSED', 'CANCELLED'] as TicketStatus[])(
    'freezes every ordinary mutation for %s',
    (status) => {
      const subject = { ...ticket, status };
      const manager = { id: 2, role: UserRole.MANAGER };
      expect(() => policy.assertCanMutateTicket(manager, subject)).toThrow(
        ConflictException,
      );
      expect(() => policy.assertCanWork(manager, subject)).toThrow(
        ConflictException,
      );
      expect(() => policy.assertCanSetPriority(manager, subject)).toThrow(
        ConflictException,
      );
    },
  );
  it.each(['RESOLVED', 'CLOSED'] as TicketStatus[])(
    'allows requester and team manager reopening %s',
    (status) => {
      policy.assertCanReopen(
        { id: 1, role: UserRole.EMPLOYEE },
        { ...ticket, status },
      );
      policy.assertCanReopen(
        { id: 2, role: UserRole.MANAGER },
        { ...ticket, status },
      );
    },
  );
  it.each([
    [3, UserRole.AGENT],
    [5, UserRole.AGENT],
    [6, UserRole.MANAGER],
    [99, UserRole.ADMIN],
    [99, UserRole.SUPER_ADMIN],
  ] as const)('denies reopen by %s/%s', (id, role) => {
    expect(() => policy.assertCanReopen({ id, role }, ticket)).toThrow(
      ForbiddenException,
    );
  });
  it('rejects reopening cancelled tickets', () => {
    expect(() =>
      policy.assertCanReopen(
        { id: 1, role: UserRole.EMPLOYEE },
        { ...ticket, status: 'CANCELLED' },
      ),
    ).toThrow(ConflictException);
  });
  it.each(['NEW', 'ASSIGNED'] as TicketStatus[])(
    'allows only requester cancellation from %s',
    (status) => {
      policy.assertCanCancel(
        { id: 1, role: UserRole.EMPLOYEE },
        { ...ticket, status },
      );
      expect(() =>
        policy.assertCanCancel(
          { id: 2, role: UserRole.MANAGER },
          { ...ticket, status },
        ),
      ).toThrow(ForbiddenException);
    },
  );
  it('does not substitute current owners for ended-cycle ownership', () => {
    const result = mapCycle(
      {
        id: 10,
        outcome: 'CLOSED',
        endingAgent: { id: 3, displayName: 'ali' },
        endingTeam: null,
        ownershipSnapshotBasis: 'END_OF_WORK',
      } as Parameters<typeof mapCycle>[0],
      false,
      {
        assignedAgent: { id: 9, displayName: 'mohammad' },
        assignedTeam: null,
      },
      UserRole.EMPLOYEE,
    );
    expect(result.ownership.agent).toEqual({ id: 3, displayName: 'ali' });
    expect(result.isEnded).toBe(true);
  });
});
