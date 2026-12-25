import { ConflictException, ForbiddenException } from '@nestjs/common';
import { TicketStatus, UserRole } from '../../generated/prisma/client';
import {
  TicketAuthorizationService,
  TicketAuthorizationSubject,
} from './ticket-authorization.service';

const user = (id: number, role: UserRole) => ({ id, role });
const ticket = (
  overrides: Partial<TicketAuthorizationSubject> = {},
): TicketAuthorizationSubject => ({
  requesterId: 10,
  assignedAgentId: 20,
  assignedTeamId: 30,
  assignedTeam: { managers: [{ managerId: 31 }, { managerId: 33 }] },
  workCycles: [{ subtasks: [] }],
  mergedIntoId: null,
  status: TicketStatus.IN_PROGRESS,
  ...overrides,
});
const support = [
  ['the assigned agent', user(20, UserRole.AGENT)],
  ['an agent of another team', user(99, UserRole.AGENT)],
  ["the team's manager", user(31, UserRole.MANAGER)],
  ['a manager of another team', user(32, UserRole.MANAGER)],
] as const;
const open = [
  TicketStatus.NEW,
  TicketStatus.ASSIGNED,
  TicketStatus.IN_PROGRESS,
  TicketStatus.WAITING_FOR_EMPLOYEE,
  TicketStatus.BLOCKED,
];
const ended = [
  TicketStatus.RESOLVED,
  TicketStatus.CLOSED,
  TicketStatus.CANCELLED,
  TicketStatus.DECLINED,
];

describe('TicketAuthorizationService', () => {
  const service = new TicketAuthorizationService();

  it.each([UserRole.ADMIN, UserRole.SUPER_ADMIN])(
    'denies %s support and other-request policies',
    (role) => {
      const actor = user(31, role);
      for (const operation of [
        () => service.assertCanMutateTicket(actor, ticket()),
        () => service.assertCanWork(actor, ticket()),
        () => service.assertCanSetPriority(actor, ticket()),
        () => service.assertCanDecline(actor, ticket()),
        () =>
          service.assertCanTransitionStatus(
            actor,
            ticket(),
            TicketStatus.RESOLVED,
          ),
      ])
        expect(operation).toThrow(ForbiddenException);
    },
  );

  it.each(Object.values(UserRole))(
    'allows %s requester actions on their own request',
    (role) => {
      const actor = user(10, role);
      expect(() => service.assertCanCreateTicket(actor)).not.toThrow();
      expect(() =>
        service.assertCanMutateTicket(actor, ticket({ status: 'NEW' })),
      ).not.toThrow();
      expect(() =>
        service.assertCanCancel(actor, ticket({ status: 'NEW' })),
      ).not.toThrow();
      expect(() =>
        service.assertCanReopen(actor, ticket({ status: 'RESOLVED' })),
      ).not.toThrow();
      expect(() =>
        service.assertCanTransitionStatus(
          actor,
          ticket({ status: 'RESOLVED' }),
          'CLOSED',
        ),
      ).not.toThrow();
    },
  );

  it.each([UserRole.EMPLOYEE, UserRole.ADMIN, UserRole.SUPER_ADMIN])(
    'gives %s no support rights on their own request',
    (role) => {
      const actor = user(10, role);
      for (const operation of [
        () => service.assertCanWork(actor, ticket()),
        () => service.assertCanSetPriority(actor, ticket()),
        () => service.assertCanDecline(actor, ticket()),
        () => service.assertCanTransitionStatus(actor, ticket(), 'RESOLVED'),
      ])
        expect(operation).toThrow(ForbiddenException);
    },
  );

  it.each([UserRole.AGENT, UserRole.MANAGER])(
    'allows %s to support a request they raised themselves',
    (role) => {
      const actor = user(10, role);
      expect(() => service.assertCanWork(actor, ticket())).not.toThrow();
      expect(() =>
        service.assertCanTransitionStatus(actor, ticket(), 'RESOLVED'),
      ).not.toThrow();
    },
  );

  it.each(Object.values(TicketStatus))(
    'restricts requester metadata in %s for everyone outside support',
    (status) => {
      for (const role of [
        UserRole.EMPLOYEE,
        UserRole.ADMIN,
        UserRole.SUPER_ADMIN,
      ]) {
        const action = () =>
          service.assertCanMutateTicket(user(10, role), ticket({ status }));
        if (status === 'NEW' || status === 'ASSIGNED')
          expect(action).not.toThrow();
        else expect(action).toThrow(ConflictException);
      }
    },
  );

  it.each(support)(
    'lets %s edit, assign, create subtasks and move the status of every open ticket',
    (_name, actor) => {
      for (const status of open) {
        expect(() =>
          service.assertCanMutateTicket(actor, ticket({ status })),
        ).not.toThrow();
        expect(() =>
          service.assertCanWork(actor, ticket({ status })),
        ).not.toThrow();
      }
      for (const [from, to] of [
        ['ASSIGNED', 'IN_PROGRESS'],
        ['IN_PROGRESS', 'WAITING_FOR_EMPLOYEE'],
        ['IN_PROGRESS', 'BLOCKED'],
        ['IN_PROGRESS', 'RESOLVED'],
        ['WAITING_FOR_EMPLOYEE', 'IN_PROGRESS'],
        ['BLOCKED', 'IN_PROGRESS'],
      ] as const)
        expect(() =>
          service.assertCanTransitionStatus(
            actor,
            ticket({ status: from }),
            to,
          ),
        ).not.toThrow();
    },
  );

  it.each(support)(
    'keeps a request waiting for approval from %s',
    (_name, actor) => {
      const pending = ticket({
        status: 'PENDING_APPROVAL',
        assignedAgentId: null,
        assignedTeamId: null,
        assignedTeam: null,
      });
      for (const operation of [
        () => service.assertCanMutateTicket(actor, pending),
        () => service.assertCanWork(actor, pending),
        () => service.assertCanSetPriority(actor, pending),
      ])
        expect(operation).toThrow(ForbiddenException);
      const own = { ...pending, requesterId: actor.id };
      expect(() => service.assertCanWork(actor, own)).toThrow(
        ConflictException,
      );
    },
  );

  it.each(ended)('freezes a %s ticket for support', (status) => {
    const terminal = ticket({ status });
    const actor = user(31, UserRole.MANAGER);
    for (const operation of [
      () => service.assertCanMutateTicket(actor, terminal),
      () => service.assertCanWork(actor, terminal),
      () => service.assertCanSetPriority(actor, terminal),
    ])
      expect(operation).toThrow(ConflictException);
  });

  it('lets only a manager of the team set the priority', () => {
    for (const id of [31, 33])
      expect(() =>
        service.assertCanSetPriority(user(id, UserRole.MANAGER), ticket()),
      ).not.toThrow();
    for (const actor of [
      user(10, UserRole.EMPLOYEE),
      user(20, UserRole.AGENT),
      user(32, UserRole.MANAGER),
    ])
      expect(() => service.assertCanSetPriority(actor, ticket())).toThrow(
        ForbiddenException,
      );
  });

  it.each([
    ['has no team', { assignedTeamId: null, assignedTeam: null }],
    [
      'has a team without an active manager',
      { assignedTeam: { managers: [] } },
    ],
  ])('lets any manager manage a ticket that %s', (_name, overrides) => {
    const manager = user(32, UserRole.MANAGER);
    expect(() =>
      service.assertCanSetPriority(manager, ticket(overrides)),
    ).not.toThrow();
    expect(() =>
      service.assertCanDecline(manager, ticket(overrides)),
    ).not.toThrow();
    const resolved = ticket({ ...overrides, status: 'RESOLVED' });
    expect(() =>
      service.assertCanTransitionStatus(manager, resolved, 'CLOSED'),
    ).not.toThrow();
    expect(() => service.assertCanReopen(manager, resolved)).not.toThrow();
    for (const actor of [
      user(20, UserRole.AGENT),
      user(11, UserRole.EMPLOYEE),
      user(32, UserRole.ADMIN),
    ]) {
      expect(() =>
        service.assertCanSetPriority(actor, ticket(overrides)),
      ).toThrow(ForbiddenException);
      expect(() => service.assertCanDecline(actor, ticket(overrides))).toThrow(
        ForbiddenException,
      );
    }
  });

  it('gives the managers of helping teams the same rights, and no fallback while one is active', () => {
    const helped = (own: number[]) => ({
      assignedTeam: { managers: own.map((managerId) => ({ managerId })) },
      workCycles: [
        { subtasks: [{ assignedTeam: { managers: [{ managerId: 40 }] } }] },
      ],
    });
    for (const own of [[31], []]) {
      const open = ticket(helped(own));
      const resolved = ticket({ ...helped(own), status: 'RESOLVED' });
      const checks = (id: number) => {
        const actor = user(id, UserRole.MANAGER);
        return [
          () => service.assertCanSetPriority(actor, open),
          () => service.assertCanDecline(actor, open),
          () => service.assertCanReopen(actor, resolved),
          () => service.assertCanTransitionStatus(actor, resolved, 'CLOSED'),
        ];
      };
      for (const check of checks(40)) expect(check).not.toThrow();
      for (const check of checks(32)) expect(check).toThrow(ForbiddenException);
    }
  });

  it("allows the requester or the team's managers to close, not agents or other managers", () => {
    const resolved = ticket({ status: TicketStatus.RESOLVED });
    for (const actor of [
      user(10, UserRole.EMPLOYEE),
      user(31, UserRole.MANAGER),
      user(33, UserRole.MANAGER),
    ]) {
      expect(() =>
        service.assertCanTransitionStatus(actor, resolved, TicketStatus.CLOSED),
      ).not.toThrow();
    }
    for (const actor of [
      user(20, UserRole.AGENT),
      user(21, UserRole.AGENT),
      user(32, UserRole.MANAGER),
    ]) {
      expect(() =>
        service.assertCanTransitionStatus(actor, resolved, TicketStatus.CLOSED),
      ).toThrow(ForbiddenException);
    }
  });

  it('forbids starting a ticket nobody has and reopening by status alone', () => {
    for (const to of [TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS])
      expect(() =>
        service.assertCanTransitionStatus(
          user(31, UserRole.MANAGER),
          ticket({ status: TicketStatus.NEW }),
          to,
        ),
      ).toThrow(ConflictException);
    expect(() =>
      service.assertCanTransitionStatus(
        user(31, UserRole.MANAGER),
        ticket({ status: TicketStatus.CLOSED }),
        TicketStatus.IN_PROGRESS,
      ),
    ).toThrow(ConflictException);
  });

  describe('assertCanDecline', () => {
    it.each(open)("lets the team's managers decline a %s ticket", (status) => {
      for (const id of [31, 33])
        expect(() =>
          service.assertCanDecline(
            user(id, UserRole.MANAGER),
            ticket({ status }),
          ),
        ).not.toThrow();
    });

    it.each(ended)('refuses to decline a %s ticket', (status) => {
      expect(() =>
        service.assertCanDecline(
          user(31, UserRole.MANAGER),
          ticket({ status }),
        ),
      ).toThrow(ConflictException);
    });

    it("refuses everyone but the team's managers", () => {
      for (const actor of [
        user(10, UserRole.EMPLOYEE),
        user(20, UserRole.AGENT),
        user(21, UserRole.AGENT),
        user(32, UserRole.MANAGER),
        user(31, UserRole.ADMIN),
        user(31, UserRole.SUPER_ADMIN),
      ])
        expect(() => service.assertCanDecline(actor, ticket())).toThrow(
          ForbiddenException,
        );
    });

    it('never reopens a declined ticket, whoever asks', () => {
      for (const actor of [
        user(10, UserRole.EMPLOYEE),
        user(31, UserRole.MANAGER),
      ])
        expect(() =>
          service.assertCanReopen(actor, ticket({ status: 'DECLINED' })),
        ).toThrow('A declined ticket cannot be reopened');
    });

    it('freezes a declined ticket and allows no status change', () => {
      expect(() =>
        service.assertActive(ticket({ status: 'DECLINED' })),
      ).toThrow(ConflictException);
      for (const to of Object.values(TicketStatus))
        expect(() =>
          service.assertCanTransitionStatus(
            user(31, UserRole.MANAGER),
            ticket({ status: 'DECLINED' }),
            to,
          ),
        ).toThrow(ConflictException);
    });
  });
});
