import { STATUS_NAMES } from './status-names';
import { operationalStatuses } from '../prisma/transactions';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { TicketStatus, UserRole } from '../../generated/prisma/client';
import { TicketAuthorizationUser } from './ticket-authorization.types';
import { ADMIN_READ_ONLY_MESSAGE, isAdminRole } from './ticket-access';
import { managersOfAllTeams, type TicketTeams } from './ticket-ownership';

export type TicketAuthorizationSubject = TicketTeams & {
  requesterId: number;
  mergedIntoId: number | null;
  assignedAgentId: number | null;
  assignedTeamId: number | null;
  status: TicketStatus;
};

export const MERGED_MESSAGE =
  'This ticket was merged into another one. Work on that ticket, or choose "Not a duplicate" first.';

const NOT_ALLOWED = 'You do not have permission to modify this ticket';

@Injectable()
export class TicketAuthorizationService {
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

  isSupport(user: TicketAuthorizationUser) {
    return user.role === UserRole.AGENT || user.role === UserRole.MANAGER;
  }

  isTeamManager(user: TicketAuthorizationUser, ticket: TicketTeams) {
    if (user.role !== UserRole.MANAGER) return false;
    const managers = managersOfAllTeams(ticket);
    return !managers.length || managers.includes(user.id);
  }

  assertActive(ticket: Pick<TicketAuthorizationSubject, 'status'>) {
    if (
      ticket.status === TicketStatus.RESOLVED ||
      ticket.status === TicketStatus.CLOSED ||
      ticket.status === TicketStatus.CANCELLED ||
      ticket.status === TicketStatus.DECLINED
    ) {
      throw new ConflictException(
        'This ticket is finished, so it and its subtasks can no longer be changed',
      );
    }
  }

  private assertApproved(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    if (ticket.status !== TicketStatus.PENDING_APPROVAL) return;
    if (ticket.requesterId !== user.id)
      throw new ForbiddenException(NOT_ALLOWED);
    throw new ConflictException(
      'This request is waiting for approval and can no longer be changed. Cancel it and submit a new request if something is wrong.',
    );
  }

  private assertNotMerged(ticket: TicketAuthorizationSubject) {
    if (ticket.mergedIntoId !== null)
      throw new ConflictException(MERGED_MESSAGE);
  }

  assertCanWork(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    this.assertActive(ticket);
    if (!this.isSupport(user)) throw new ForbiddenException(NOT_ALLOWED);
    this.assertApproved(user, ticket);
    this.assertNotMerged(ticket);
  }

  assertCanMutateTicket(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    this.assertActive(ticket);
    this.assertApproved(user, ticket);
    if (this.isSupport(user)) {
      this.assertNotMerged(ticket);
      return;
    }
    if (ticket.requesterId === user.id) {
      if (
        ticket.status === TicketStatus.NEW ||
        ticket.status === TicketStatus.ASSIGNED
      )
        return;
      throw new ConflictException(
        'Support work has started. Add new information in the conversation so the support team can see the update.',
      );
    }
    throw new ForbiddenException(NOT_ALLOWED);
  }

  assertCanSetPriority(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    this.assertActive(ticket);
    this.assertApproved(user, ticket);
    if (!this.isTeamManager(user, ticket))
      throw new ForbiddenException(
        "Only a manager of one of the ticket's teams can change the priority",
      );
    this.assertNotMerged(ticket);
  }

  assertCanReopen(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    if (ticket.requesterId !== user.id && !this.isTeamManager(user, ticket))
      throw new ForbiddenException(
        "Only the requester or a manager of one of the ticket's teams can reopen it",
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

  assertCanDecline(
    user: TicketAuthorizationUser,
    ticket: TicketAuthorizationSubject,
  ) {
    this.assertServiceDeskUser(user);
    this.assertNotAdminReader(user, ticket);
    if (!this.isTeamManager(user, ticket))
      throw new ForbiddenException(
        "Only a manager of one of the ticket's teams can decline it",
      );
    if (
      !(operationalStatuses as readonly TicketStatus[]).includes(ticket.status)
    )
      throw new ConflictException('Only an open ticket can be declined');
    this.assertNotMerged(ticket);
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
        'A request can be cancelled only before support starts working on it',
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
        `A ticket that is "${STATUS_NAMES[ticket.status]}" can't be set to "${STATUS_NAMES[to]}"`,
      );
    }
    if (to === TicketStatus.CLOSED) {
      if (ticket.requesterId === user.id || this.isTeamManager(user, ticket))
        return;
      throw new ForbiddenException(
        "Only the requester or a manager of one of the ticket's teams can close it",
      );
    }
    if (this.isSupport(user)) {
      this.assertNotMerged(ticket);
      return;
    }
    throw new ForbiddenException(
      'You do not have permission to change this ticket status',
    );
  }
}
