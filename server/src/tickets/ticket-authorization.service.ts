import { operationalStatuses } from '../prisma/transactions';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma, TicketStatus, UserRole } from '../../generated/prisma/client';
import { TicketAuthorizationUser } from './ticket-authorization.types';
import { ADMIN_READ_ONLY_MESSAGE, isAdminRole } from './ticket-access';

export type TicketAuthorizationSubject = {
  requesterId: number;
  assignedManagerId: number | null;
  assignedAgentId: number | null;
  assignedTeamId: number | null;
  status: TicketStatus;
  assignedTeam: { teamLeadId: number | null } | null;
};

export type SubtaskAuthorizationSubject = {
  assignedAgentId: number | null;
  assignedTeamId: number | null;
  assignedTeam: { teamLeadId: number | null } | null;
  ticket: TicketAuthorizationSubject;
};

@Injectable()
export class TicketAuthorizationService {
  responsibleManagerTeamWhere(managerId: number): Prisma.TeamWhereInput {
    return {
      archivedAt: null,
      OR: [{ managers: { some: { managerId } } }, { scope: 'GLOBAL' }],
    };
  }

  assertServiceDeskUser(user: TicketAuthorizationUser) {
    if (!Object.values(UserRole).includes(user.role))
      throw new ForbiddenException('Unknown company role');
  }

  /**
   * Administrators read every ticket but change only their own requests.
   * Called first by every check on an existing ticket, so the refusal reads
   * the same everywhere.
   */
  assertNotAdminReader(
    user: TicketAuthorizationUser,
    ticket: { requesterId: number },
  ) {
    if (isAdminRole(user.role) && ticket.requesterId !== user.id)
      throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
  }

  assertCanCreateTicket(user: TicketAuthorizationUser) {
    this.assertServiceDeskUser(user);
  }

  isResponsibleManager(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    return (
      user.role === UserRole.MANAGER && ticket.assignedManagerId === user.id
    );
  }

  isTeamLead(
    user: TicketAuthorizationUser,
    team: { teamLeadId: number | null } | null,
  ) {
    return user.role === UserRole.AGENT && team?.teamLeadId === user.id;
  }

  assertActive(ticket: TicketAuthorizationSubject) {
    if (
      ticket.status === TicketStatus.RESOLVED ||
      ticket.status === TicketStatus.CLOSED ||
      ticket.status === TicketStatus.CANCELLED ||
      ticket.status === TicketStatus.DECLINED
    ) {
      throw new ConflictException(
        'Terminal tickets freeze metadata, ownership and subtasks',
      );
    }
  }

  /** The assigned agent, the team's lead or the responsible manager. */
  isSupportActor(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    return (
      (user.role === UserRole.AGENT && ticket.assignedAgentId === user.id) ||
      this.isTeamLead(user, ticket.assignedTeam) ||
      this.isResponsibleManager(user, ticket)
    );
  }

  assertCanMutateTicket(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    this.assertActive(ticket);
    if (this.isSupportActor(user, ticket)) return;
    if (ticket.requesterId === user.id) {
      if (ticket.status === TicketStatus.PENDING_APPROVAL)
        throw new ConflictException(
          'This request is waiting for approval and can no longer be changed. Cancel it and submit a new request if something is wrong.',
        );
      if (
        ticket.status === TicketStatus.NEW ||
        ticket.status === TicketStatus.ASSIGNED
      )
        return;
      throw new ConflictException(
        'Support work has started. Add new information in the conversation so the support team can see the update.',
      );
    }
    throw new ForbiddenException(
      'You do not have permission to modify this ticket',
    );
  }

  assertCanAssignManager(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    if (user.role !== UserRole.MANAGER)
      throw new ForbiddenException('Only managers may assign responsibility');
    this.assertActive(ticket);
    if (ticket.status === TicketStatus.NEW && ticket.assignedManagerId === null)
      return;
    if (this.isResponsibleManager(user, ticket)) return;
    throw new ForbiddenException(
      'Only the responsible manager may transfer this ticket',
    );
  }

  /**
   * Priority drives the response targets, so only the people who own the
   * work decide it: the responsible manager or the assigned team's lead.
   */
  assertCanSetPriority(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    this.assertActive(ticket);
    if (
      this.isResponsibleManager(user, ticket) ||
      this.isTeamLead(user, ticket.assignedTeam)
    )
      return;
    throw new ForbiddenException(
      'Only the responsible manager or the team lead can change priority',
    );
  }

  assertCanAssignTicket(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
    teamId: number,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    this.assertActive(ticket);
    if (this.isResponsibleManager(user, ticket)) return;
    if (
      this.isTeamLead(user, ticket.assignedTeam) &&
      teamId === ticket.assignedTeamId
    )
      return;
    throw new ForbiddenException(
      'Only the responsible manager may change the team; its Team Lead may assign agents',
    );
  }

  assertCanCreateSubtask(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
    teamId: number | null,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    this.assertActive(ticket);
    if (this.isResponsibleManager(user, ticket)) return;
    if (
      this.isTeamLead(user, ticket.assignedTeam) &&
      teamId !== null &&
      teamId === ticket.assignedTeamId
    )
      return;
    throw new ForbiddenException(
      'Subtask creation requires responsible-manager or parent-team lead authority',
    );
  }

  assertCanMutateSubtask(
    user: TicketAuthorizationUser,
    subtask: SubtaskAuthorizationSubject,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, subtask.ticket);
    this.assertActive(subtask.ticket);
    if (this.isResponsibleManager(user, subtask.ticket)) return;
    if (this.isTeamLead(user, subtask.assignedTeam)) return;
    if (user.role === UserRole.AGENT && subtask.assignedAgentId === user.id)
      return;
    throw new ForbiddenException(
      'Only the subtask assignee, its Team Lead, or responsible manager may modify it',
    );
  }

  assertCanAssignSubtask(
    user: TicketAuthorizationUser,
    subtask: SubtaskAuthorizationSubject,
    teamId: number | null,
  ) {
    this.assertCanMutateSubtask(user, subtask);
    if (this.isResponsibleManager(user, subtask.ticket)) return;
    if (
      this.isTeamLead(user, subtask.assignedTeam) &&
      teamId !== null &&
      teamId === subtask.assignedTeamId
    )
      return;
    throw new ForbiddenException(
      'Only the responsible manager may move subtasks; their Team Lead may assign agents',
    );
  }

  assertCanReopen(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    if (!(
      ticket.requesterId === user.id || this.isResponsibleManager(user, ticket)
    ))
      throw new ForbiddenException(
        'Only the requester or responsible manager may reopen',
      );
    if (ticket.status === TicketStatus.DECLINED)
      throw new ConflictException(
        'A declined ticket cannot be reopened. Raise a new request instead.',
      );
    if (
      ticket.status !== TicketStatus.RESOLVED &&
      ticket.status !== TicketStatus.CLOSED
    )
      throw new ConflictException('Only resolved or closed tickets may reopen');
  }

  /**
   * Only the responsible manager may decline, and only an open ticket. An
   * unclaimed intake ticket must be taken first, so every decline has an owner.
   */
  assertCanDecline(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    if (user.role !== UserRole.MANAGER)
      throw new ForbiddenException(
        'Only the responsible manager may decline a ticket',
      );
    if (
      !(operationalStatuses as readonly TicketStatus[]).includes(ticket.status)
    )
      throw new ConflictException('Only an open ticket can be declined');
    if (ticket.assignedManagerId === null)
      throw new ConflictException(
        'Take this ticket first; then you can decline it',
      );
    if (!this.isResponsibleManager(user, ticket))
      throw new ForbiddenException(
        'Only the responsible manager may decline a ticket',
      );
  }

  assertCanCancel(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    this.assertNotAdminReader(user, ticket);
    if (ticket.requesterId !== user.id)
      throw new ForbiddenException('Only the requester may cancel');
    if (
      ticket.status !== TicketStatus.NEW &&
      ticket.status !== TicketStatus.ASSIGNED &&
      ticket.status !== TicketStatus.PENDING_APPROVAL
    )
      throw new ConflictException(
        'Cancellation requires NEW, ASSIGNED or PENDING_APPROVAL',
      );
  }

  assertCanTransitionStatus(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
    to: TicketStatus,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    const transitions: Record<TicketStatus, TicketStatus[]> = {
      NEW: [],
      ASSIGNED: [TicketStatus.IN_PROGRESS],
      IN_PROGRESS: [
        TicketStatus.WAITING_FOR_EMPLOYEE,
        TicketStatus.BLOCKED,
        TicketStatus.RESOLVED,
      ],
      WAITING_FOR_EMPLOYEE: [TicketStatus.IN_PROGRESS],
      BLOCKED: [TicketStatus.IN_PROGRESS],
      RESOLVED: [TicketStatus.CLOSED],
      CLOSED: [],
      CANCELLED: [],
      DECLINED: [],
      PENDING_APPROVAL: [],
    };
    if (!transitions[ticket.status].includes(to)) {
      throw new ConflictException(
        `The ticket cannot transition from ${ticket.status} to ${to}`,
      );
    }
    if (to === TicketStatus.CLOSED) {
      if (
        ticket.requesterId === user.id ||
        this.isResponsibleManager(user, ticket)
      )
        return;
    } else if (
      this.isResponsibleManager(user, ticket) ||
      this.isTeamLead(user, ticket.assignedTeam) ||
      (user.role === UserRole.AGENT && ticket.assignedAgentId === user.id)
    )
      return;
    throw new ForbiddenException(
      'You do not have permission to change this ticket status',
    );
  }
}
