import { createHash } from 'node:crypto';
import { UploadBatch } from './attachment-storage';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  SubtaskStatus,
  TicketStatus,
  UserRole,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TicketAuthorizationService } from './ticket-authorization.service';
import { TicketAuthorizationUser } from './ticket-authorization.types';
import { TicketRoutingService } from './ticket-routing.service';
import {
  lockUser,
  requireActiveActor,
  serializable,
} from '../prisma/transactions';
import { DeclineTicketDto } from './dto/decline-ticket.dto';
import {
  notifyApproversOfSupportDecline,
  planApproval,
  recordApproval,
  recordApprovalNotRequested,
  withdrawApproval,
} from '../approvals/approval-flow';
import { ReopenTicketDto } from './dto/reopen-ticket.dto';
import { AssignTicketDto } from './dto/assign-ticket.dto';
import { UpdateTicketManagerDto } from './dto/update-ticket-manager.dto';
import { CreateSubtaskDto } from './dto/create-subtask.dto';
import { UpdateSubtaskDto } from './dto/update-subtask.dto';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { UpdateTicketDto } from './dto/update-ticket.dto';
import {
  notify,
  supportRecipients,
  notifyWatchers,
} from '../notifications/notification-events';
import {
  FORM_CHANGED,
  FormAnswers,
  answersForCurrentForm,
  sameAnswers,
  storedFields,
  validateAnswers,
} from './category-forms';
import { dueTimes, resumeAfterWaiting } from './sla';
import { runtimeSettings } from '../settings/runtime-settings';

type Database = Prisma.TransactionClient;
const ticketInclude = {
  assignedTeam: { select: { teamLeadId: true } },
  workCycles: { orderBy: { sequenceNumber: 'desc' }, take: 1 },
  affectedRegions: true,
  affectedDepartments: true,
} satisfies Prisma.TicketInclude;
type EditableTicket = Prisma.TicketGetPayload<{
  include: typeof ticketInclude;
}>;

@Injectable()
export class TicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: TicketAuthorizationService,
    private readonly routing: TicketRoutingService,
  ) {}

  async create(
    user: TicketAuthorizationUser,
    dto: CreateTicketDto,
    batch?: UploadBatch,
  ) {
    this.authorization.assertCanCreateTicket(user);

    const allRegions = dto.allRegions ?? false;
    const allDepartments = dto.allDepartments ?? false;
    this.validateScope(allRegions, dto.affectedRegionIds, 'regions');
    this.validateScope(
      allDepartments,
      dto.affectedDepartmentIds,
      'departments',
    );
    this.rejectDuplicateTags(dto.tagIds ?? []);

    const creationHash = createHash('sha256')
      .update(
        JSON.stringify([
          dto.title,
          dto.description,
          dto.categoryId,
          dto.formVersionId ?? null,
          dto.formAnswers ?? null,
          allRegions,
          allDepartments,
          [...dto.affectedRegionIds].sort((a, b) => a - b),
          [...dto.affectedDepartmentIds].sort((a, b) => a - b),
          [...(dto.tagIds ?? [])].sort((a, b) => a - b),
          (batch?.files ?? []).map(
            ({ filename, contentType, byteSize, digest }) => ({
              filename,
              contentType,
              byteSize,
              digest,
            }),
          ),
        ]),
      )
      .digest('hex');
    const replay = async (db: Database) => {
      const existing = await db.ticket.findUnique({
        where: {
          requesterId_clientRequestId: {
            requesterId: user.id,
            clientRequestId: dto.clientRequestId,
          },
        },
      });
      if (existing && existing.creationHash !== creationHash)
        throw new ConflictException(
          'Request key was already used for different content',
        );
      return existing;
    };
    let created = false;
    try {
      const result = await serializable(this.prisma, async (db) => {
        await requireActiveActor(db, user);
        const existing = await replay(db);
        if (existing) return existing;
        const category = await this.requireCategory(dto.categoryId, db);
        // An approval category waits for line manager approval before
        // routing and the response clock start.
        const approvalRule = category.approvalRule;
        const plan = approvalRule
          ? await planApproval(db, approvalRule, user.id)
          : null;
        const pending = plan?.kind === 'pending';
        const form = await answersForCurrentForm(
          db,
          dto.categoryId,
          dto.formVersionId,
          dto.formAnswers,
        );
        await this.requireTags(dto.tagIds ?? [], db);
        await this.requireRegions(dto.affectedRegionIds, db);
        await this.requireDepartments(dto.affectedDepartmentIds, db);
        const assignedManagerId = pending
          ? null
          : await this.routing.assignManager(db, dto.categoryId);
        const now = new Date();
        const priority = runtimeSettings().defaultPriority;
        const due = pending
          ? {}
          : dueTimes({
              priority,
              createdAt: now,
              firstRespondedAt: null,
              resolutionClockStartedAt: now,
              slaPausedMinutes: 0,
            });
        const ticket = await db.ticket.create({
          data: {
            priority,
            ...due,
            attachments: {
              create: (batch?.files ?? []).map(({ digest, ...file }) => {
                void digest; // Digest participates in upload validation, not persistence.
                return { ...file, uploaderId: user.id };
              }),
            },
            clientRequestId: dto.clientRequestId,
            creationHash,
            createdAt: now,
            workCycles: {
              create: {
                sequenceNumber: 1,
                type: 'ORIGINAL',
                startedAt: now,
                startedById: user.id,
              },
            },
            title: dto.title,
            description: dto.description,
            requesterId: user.id,
            assignedManagerId,
            assignedTeamId: null,
            assignedAgentId: null,
            status: pending ? TicketStatus.PENDING_APPROVAL : TicketStatus.NEW,
            categoryId: dto.categoryId,
            allRegions,
            allDepartments,
            affectedRegions: {
              create: dto.affectedRegionIds.map((regionId) => ({ regionId })),
            },
            affectedDepartments: {
              create: dto.affectedDepartmentIds.map((departmentId) => ({
                departmentId,
              })),
            },
            tags: { create: (dto.tagIds ?? []).map((tagId) => ({ tagId })) },
            ...(form
              ? {
                  formSubmissions: {
                    create: {
                      formVersionId: form.form.id,
                      answers: form.answers,
                      createdById: user.id,
                      createdAt: now,
                    },
                  },
                }
              : {}),
          },
        });
        if (approvalRule && plan)
          await recordApproval(db, ticket.id, approvalRule, plan, user.id, now);
        created = true;
        return ticket;
      });
      if (batch && created) batch.used = true;
      return result;
    } catch (error) {
      if (
        !(error instanceof ConflictException) &&
        !(
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        )
      )
        throw error;
      const existing = await serializable(this.prisma, async (db) => {
        await requireActiveActor(db, user);
        return replay(db);
      });
      if (existing) return existing;
      throw error;
    }
  }

  async update(
    ticketId: number,
    user: TicketAuthorizationUser,
    dto: UpdateTicketDto,
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      this.authorization.assertCanMutateTicket(user, ticket);
      this.assertExpectedVersion(ticket, dto.expectedUpdatedAt);
      const allRegions = dto.allRegions ?? ticket.allRegions;
      const allDepartments = dto.allDepartments ?? ticket.allDepartments;
      const regionIds =
        dto.affectedRegionIds ??
        (dto.allRegions === true
          ? []
          : ticket.affectedRegions.map(({ regionId }) => regionId));
      const departmentIds =
        dto.affectedDepartmentIds ??
        (dto.allDepartments === true
          ? []
          : ticket.affectedDepartments.map(({ departmentId }) => departmentId));
      this.validateScope(allRegions, regionIds, 'regions');
      this.validateScope(allDepartments, departmentIds, 'departments');
      const categoryChanged =
        dto.categoryId !== undefined && dto.categoryId !== ticket.categoryId;
      const newCategory = categoryChanged
        ? await this.requireCategory(dto.categoryId!, db)
        : null;
      const approvalRule = newCategory?.approvalRule ?? null;
      // A requester can't skip approval by switching category after
      // submitting; support may move a ticket, and history says it skipped.
      if (approvalRule && !this.authorization.isSupportActor(user, ticket))
        throw new ConflictException(
          'This category needs approval. Please submit a new request.',
        );
      if (approvalRule)
        await recordApprovalNotRequested(
          db,
          ticketId,
          approvalRule,
          user.id,
          new Date(),
        );
      if (dto.priority !== undefined && dto.priority !== ticket.priority)
        this.authorization.assertCanSetPriority(user, ticket);
      if (categoryChanged || dto.formAnswers !== undefined)
        await this.updateFormAnswers(
          db,
          ticket,
          user.id,
          categoryChanged ? dto.categoryId! : null,
          dto.formVersionId,
          dto.formAnswers,
        );
      if (dto.affectedRegionIds !== undefined)
        await this.requireRegions(
          regionIds.filter(
            (id) => !ticket.affectedRegions.some((r) => r.regionId === id),
          ),
          db,
        );
      if (dto.affectedDepartmentIds !== undefined)
        await this.requireDepartments(
          departmentIds.filter(
            (id) =>
              !ticket.affectedDepartments.some((d) => d.departmentId === id),
          ),
          db,
        );
      if (dto.tagIds !== undefined) {
        this.rejectDuplicateTags(dto.tagIds);
        const retained = await db.ticketTagOnTicket.findMany({
          where: { ticketId },
          select: { tagId: true },
        });
        await this.requireTags(
          dto.tagIds.filter((id) => !retained.some((tag) => tag.tagId === id)),
          db,
        );
      }
      if (dto.allRegions !== undefined || dto.affectedRegionIds !== undefined) {
        await db.ticketRegion.deleteMany({ where: { ticketId } });
        await db.ticketRegion.createMany({
          data: regionIds.map((regionId) => ({ ticketId, regionId })),
        });
      }
      if (
        dto.allDepartments !== undefined ||
        dto.affectedDepartmentIds !== undefined
      ) {
        await db.ticketDepartment.deleteMany({ where: { ticketId } });
        await db.ticketDepartment.createMany({
          data: departmentIds.map((departmentId) => ({
            ticketId,
            departmentId,
          })),
        });
      }
      if (dto.tagIds !== undefined) {
        await db.ticketTagOnTicket.deleteMany({ where: { ticketId } });
        await db.ticketTagOnTicket.createMany({
          data: dto.tagIds.map((tagId) => ({ ticketId, tagId })),
        });
      }
      const priorityChanged =
        dto.priority !== undefined && dto.priority !== ticket.priority;
      if (priorityChanged)
        await db.ticketPriorityChange.create({
          data: {
            ticketId,
            fromPriority: ticket.priority,
            toPriority: dto.priority!,
            changedById: user.id,
          },
        });
      return db.ticket.update({
        where: { id: ticketId },
        data: {
          title: dto.title,
          description: dto.description,
          categoryId: dto.categoryId,
          allRegions,
          allDepartments,
          // A new priority recomputes the targets from the original start.
          ...(priorityChanged
            ? {
                priority: dto.priority,
                ...dueTimes({ ...ticket, priority: dto.priority! }),
              }
            : {}),
        },
      });
    });
  }

  /**
   * Replaces a ticket's form answers. The previous answers stay as history
   * (superseded), so a category change or correction never rewrites them.
   */
  private async updateFormAnswers(
    db: Database,
    ticket: EditableTicket,
    actorId: number,
    newCategoryId: number | null,
    formVersionId: number | null | undefined,
    answers: Record<string, unknown> | undefined,
  ) {
    const current = await db.ticketFormSubmission.findFirst({
      where: { ticketId: ticket.id, supersededAt: null },
      include: { formVersion: { select: { id: true, fields: true } } },
    });
    let next: { formVersionId: number; answers: FormAnswers } | null;
    if (newCategoryId !== null) {
      const resolved = await answersForCurrentForm(
        db,
        newCategoryId,
        formVersionId,
        answers,
      );
      next = resolved
        ? { formVersionId: resolved.form.id, answers: resolved.answers }
        : null;
    } else if (current) {
      // Same category: answers stay tied to the questions originally asked.
      if (
        formVersionId !== undefined &&
        formVersionId !== current.formVersion.id
      )
        throw new ConflictException(FORM_CHANGED);
      next = {
        formVersionId: current.formVersion.id,
        answers: validateAnswers(
          storedFields(current.formVersion.fields),
          answers,
        ),
      };
    } else {
      // An older ticket with no answers yet answers the category's current form.
      const resolved = await answersForCurrentForm(
        db,
        ticket.categoryId,
        formVersionId,
        answers,
      );
      next = resolved
        ? { formVersionId: resolved.form.id, answers: resolved.answers }
        : null;
    }
    if (
      current &&
      next &&
      current.formVersionId === next.formVersionId &&
      sameAnswers(current.answers, next.answers)
    )
      return;
    const now = new Date();
    if (current)
      await db.ticketFormSubmission.update({
        where: { id: current.id },
        data: { supersededAt: now },
      });
    if (next)
      await db.ticketFormSubmission.create({
        data: {
          ticketId: ticket.id,
          formVersionId: next.formVersionId,
          answers: next.answers,
          createdById: actorId,
          createdAt: now,
        },
      });
  }

  async assignManager(
    ticketId: number,
    user: TicketAuthorizationUser,
    dto: UpdateTicketManagerDto,
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      this.authorization.assertCanAssignManager(user, ticket);
      const manager = await lockUser(db, dto.assignedManagerId);
      if (!manager) throw new NotFoundException('Manager not found');
      if (manager.status !== 'ACTIVE' || !manager.activatedAt)
        throw new BadRequestException('Responsible manager must be active');
      if (manager?.role !== UserRole.MANAGER)
        throw new BadRequestException('Responsible user must be a MANAGER');
      const result = await db.ticket.updateMany({
        where: {
          id: ticketId,
          assignedManagerId: ticket.assignedManagerId,
          status: ticket.status,
        },
        data: { assignedManagerId: dto.assignedManagerId },
      });
      if (result.count !== 1)
        throw new ConflictException(
          'Ticket ownership changed; reload before retrying',
        );
      if (
        ticket.assignedManagerId !== null &&
        ticket.assignedManagerId !== dto.assignedManagerId
      )
        await notify(db, [dto.assignedManagerId], {
          type: 'MANAGER_TRANSFERRED',
          actorUserId: user.id,
          ticketId,
        });
      return db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    });
  }

  async assign(
    ticketId: number,
    user: TicketAuthorizationUser,
    dto: AssignTicketDto,
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      const teamId =
        dto.teamId === undefined ? ticket.assignedTeamId : dto.teamId;
      const agentId =
        dto.agentId === undefined ? ticket.assignedAgentId : dto.agentId;
      if (teamId === null)
        throw new BadRequestException(
          'Primary team must be explicitly assigned and cannot be cleared',
        );
      this.authorization.assertCanAssignTicket(user, ticket, teamId);
      this.assertExpectedVersion(ticket, dto.expectedUpdatedAt);
      if (this.authorization.isResponsibleManager(user, ticket)) {
        await db.$queryRaw`SELECT "teamId" FROM "TeamManager" WHERE "teamId" = ${teamId} FOR SHARE`;
      }
      await this.validateAssignment(db, teamId, agentId);
      if (
        this.authorization.isResponsibleManager(user, ticket) &&
        !(await db.team.findFirst({
          where: {
            id: teamId,
            ...this.authorization.responsibleManagerTeamWhere(user.id),
          },
          select: { id: true },
        }))
      )
        throw new ForbiddenException(
          'Responsible managers may select only their organizationally managed teams or GLOBAL teams',
        );
      const result = await db.ticket.update({
        where: { id: ticketId },
        data: {
          assignedTeamId: teamId,
          assignedAgentId: agentId,
          status:
            ticket.status === TicketStatus.NEW
              ? TicketStatus.ASSIGNED
              : ticket.status,
        },
      });
      if (agentId !== null && agentId !== ticket.assignedAgentId)
        await notify(db, [agentId], {
          type: 'PRIMARY_AGENT_ASSIGNED',
          actorUserId: user.id,
          ticketId,
        });
      return result;
    });
  }

  async updateStatus(
    ticketId: number,
    user: TicketAuthorizationUser,
    status: TicketStatus,
    resolutionSummary?: string,
    expectedUpdatedAt?: string,
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      this.assertExpectedVersion(ticket, expectedUpdatedAt);
      this.authorization.assertCanTransitionStatus(user, ticket, status);
      if (status === TicketStatus.RESOLVED) {
        resolutionSummary = resolutionSummary?.trim();
        if (!resolutionSummary)
          throw new BadRequestException(
            'Resolution summary is required when resolving',
          );
      }
      if (resolutionSummary !== undefined && status !== TicketStatus.RESOLVED)
        throw new BadRequestException(
          'Resolution summary is only accepted when resolving',
        );
      const now = new Date();
      if (status === TicketStatus.RESOLVED)
        await this.endCycle(
          db,
          ticket,
          user.id,
          'RESOLVED',
          now,
          resolutionSummary,
        );
      if (status === TicketStatus.CLOSED)
        await db.ticketWorkCycle.update({
          where: { id: this.currentCycle(ticket).id },
          data: {
            outcome: 'CLOSED',
            closedAt: now,
            closedById: user.id,
            closeSource: 'MANUAL',
          },
        });
      const leavesWaiting =
        ticket.status === TicketStatus.WAITING_FOR_EMPLOYEE &&
        status !== TicketStatus.WAITING_FOR_EMPLOYEE;
      const result = await db.ticket.update({
        where: { id: ticketId },
        data: {
          status,
          // Waiting on the requester pauses the resolution clock.
          ...(leavesWaiting ? resumeAfterWaiting(ticket, now) : {}),
          ...(status === TicketStatus.RESOLVED && !ticket.firstRespondedAt
            ? { firstRespondedAt: now }
            : {}),
          waitingSince:
            status === TicketStatus.WAITING_FOR_EMPLOYEE ? now : null,
          ...(status === TicketStatus.RESOLVED ? { resolvedAt: now } : {}),
          ...(status === TicketStatus.CLOSED ? { closedAt: now } : {}),
        },
      });
      if (status === 'WAITING_FOR_EMPLOYEE' || status === 'RESOLVED') {
        await notify(db, [ticket.requesterId], {
          type: status,
          actorUserId: user.id,
          ticketId,
        });
        await notifyWatchers(db, {
          type: status,
          actorUserId: user.id,
          ticketId,
          requesterId: ticket.requesterId,
        });
      }
      return result;
    });
  }

  async createSubtask(
    ticketId: number,
    user: TicketAuthorizationUser,
    dto: CreateSubtaskDto,
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      const assignedTeamId = dto.assignedTeamId ?? null;
      const assignedAgentId = dto.assignedAgentId ?? null;
      this.authorization.assertCanCreateSubtask(user, ticket, assignedTeamId);
      await this.validateAssignment(db, assignedTeamId, assignedAgentId);
      const result = await db.subtask.create({
        data: {
          ticketId,
          createdInCycleId: this.currentCycle(ticket).id,
          title: dto.title,
          description: dto.description,
          assignedTeamId,
          assignedAgentId,
        },
      });
      if (assignedAgentId !== null)
        await notify(db, [assignedAgentId], {
          type: 'SUBTASK_ASSIGNED',
          actorUserId: user.id,
          ticketId,
          subtaskId: result.id,
        });
      return result;
    });
  }

  async updateSubtask(
    subtaskId: number,
    user: TicketAuthorizationUser,
    dto: UpdateSubtaskDto,
  ) {
    this.authorization.assertServiceDeskUser(user);
    const parent = await this.prisma.subtask.findUnique({
      where: { id: subtaskId },
      select: { ticketId: true },
    });
    if (!parent) throw new NotFoundException('Subtask not found');
    return this.withTicket(parent.ticketId, user, async (db, ticket) => {
      const subtask = await db.subtask.findUnique({
        where: { id: subtaskId },
        include: { assignedTeam: { select: { teamLeadId: true } } },
      });
      if (!subtask) throw new NotFoundException('Subtask not found');
      if (subtask.createdInCycleId !== this.currentCycle(ticket).id)
        throw new ConflictException(
          'Historical cycle subtasks are permanently frozen',
        );
      const subject = { ...subtask, ticket };
      this.authorization.assertCanMutateSubtask(user, subject);
      const assignedTeamId =
        dto.assignedTeamId === undefined
          ? subtask.assignedTeamId
          : dto.assignedTeamId;
      const assignedAgentId =
        dto.assignedAgentId === undefined
          ? subtask.assignedAgentId
          : dto.assignedAgentId;
      if (
        dto.assignedTeamId !== undefined ||
        dto.assignedAgentId !== undefined
      ) {
        this.authorization.assertCanAssignSubtask(
          user,
          subject,
          assignedTeamId,
        );
        await this.validateAssignment(db, assignedTeamId, assignedAgentId);
      }
      if (dto.status === 'TODO' || dto.status === 'IN_PROGRESS')
        await this.validateAssignment(db, assignedTeamId, assignedAgentId);
      const result = await db.subtask.update({
        where: { id: subtaskId },
        data: {
          title: dto.title,
          description: dto.description,
          status: dto.status,
          assignedTeamId,
          assignedAgentId,
          ...(dto.status === undefined
            ? {}
            : {
                completedById:
                  dto.status === SubtaskStatus.COMPLETED
                    ? subtask.status === SubtaskStatus.COMPLETED
                      ? subtask.completedById
                      : user.id
                    : null,
                completedAt:
                  dto.status === SubtaskStatus.COMPLETED
                    ? (subtask.completedAt ?? new Date())
                    : null,
              }),
        },
      });
      if (
        assignedAgentId !== null &&
        assignedAgentId !== subtask.assignedAgentId
      )
        await notify(db, [assignedAgentId], {
          type: 'SUBTASK_ASSIGNED',
          actorUserId: user.id,
          ticketId: ticket.id,
          subtaskId,
        });
      return result;
    });
  }

  private assertExpectedVersion(ticket: EditableTicket, expected?: string) {
    if (
      expected !== undefined &&
      ticket.updatedAt.getTime() !== Date.parse(expected)
    )
      throw new ConflictException(
        'This ticket changed while you were working on it. Reload it and try again.',
      );
  }

  private async validateAssignment(
    db: Database,
    teamId: number | null,
    agentId: number | null,
  ) {
    if (teamId === null) {
      if (agentId !== null)
        throw new BadRequestException(
          'An assigned agent requires an assigned team',
        );
      return;
    }
    await this.requireActiveTeam(db, teamId);
    if (agentId !== null) {
      const agent = await lockUser(db, agentId);
      if (!agent || agent.status !== 'ACTIVE' || !agent.activatedAt)
        throw new BadRequestException('Assigned agent must be active');
      const member = await db.teamMember.findUnique({
        where: { teamId_userId: { teamId, userId: agentId } },
        select: { user: { select: { role: true } } },
      });
      if (member?.user.role !== UserRole.AGENT) {
        throw new BadRequestException(
          'Assigned agent must be an AGENT member of the destination team; explicitly clear or change an incompatible agent',
        );
      }
    }
  }

  private async requireActiveTeam(db: Database, teamId: number) {
    await db.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR SHARE`;
    const team = await db.team.findUnique({
      where: { id: teamId },
      select: { id: true, archivedAt: true },
    });
    if (!team) throw new NotFoundException('Team not found');
    if (team.archivedAt) throw new ConflictException('Team is archived');
  }

  private async withTicket<T>(
    id: number,
    user: TicketAuthorizationUser,
    action: (db: Database, ticket: EditableTicket) => Promise<T>,
  ): Promise<T> {
    this.authorization.assertServiceDeskUser(user);
    return serializable(this.prisma, async (db) => {
      const rows = await db.$queryRaw<
        Array<{ id: number }>
      >`SELECT id FROM "Ticket" WHERE id = ${id} FOR UPDATE`;
      if (rows.length === 0) throw new NotFoundException('Ticket not found');
      await requireActiveActor(db, user);
      const ticket = await db.ticket.findUniqueOrThrow({
        where: { id },
        include: ticketInclude,
      });
      return action(db, ticket);
    });
  }

  private currentCycle(ticket: EditableTicket) {
    const cycle = ticket.workCycles[0];
    if (!cycle)
      throw new ConflictException('Ticket requires work-cycle migration');
    return cycle;
  }

  private async endCycle(
    db: Database,
    ticket: EditableTicket,
    actorId: number,
    outcome: 'RESOLVED' | 'CANCELLED' | 'DECLINED',
    now: Date,
    resolutionSummary?: string,
    decline?: Pick<DeclineTicketDto, 'category' | 'reason'>,
  ) {
    await db.ticketWorkCycle.update({
      where: { id: this.currentCycle(ticket).id },
      data: {
        outcome,
        endedAt: now,
        endedById: actorId,
        resolutionSummary,
        ...(decline
          ? {
              declineSource: 'SUPPORT',
              declineCategory: decline.category,
              declineReason: decline.reason,
            }
          : {}),
        endingManagerId: ticket.assignedManagerId,
        endingTeamId: ticket.assignedTeamId,
        endingAgentId: ticket.assignedAgentId,
        ownershipSnapshotBasis: 'END_OF_WORK',
        ownershipCapturedAt: now,
      },
    });
  }

  cancel(ticketId: number, user: TicketAuthorizationUser) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      this.authorization.assertCanCancel(user, ticket);
      const now = new Date();
      await this.endCycle(db, ticket, user.id, 'CANCELLED', now);
      if (ticket.status === TicketStatus.PENDING_APPROVAL)
        await withdrawApproval(db, ticketId, user.id, now);
      return db.ticket.update({
        where: { id: ticketId },
        data: { status: 'CANCELLED' },
      });
    });
  }

  /**
   * Support says no: the work cycle ends as DECLINED with a category and a
   * reason the requester sees. Final: no reopening, no rating, conversation
   * read-only. Open subtasks stay frozen, as on resolve and cancel.
   */
  decline(
    ticketId: number,
    user: TicketAuthorizationUser,
    dto: DeclineTicketDto,
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      this.assertExpectedVersion(ticket, dto.expectedUpdatedAt);
      this.authorization.assertCanDecline(user, ticket);
      const reason = dto.reason.trim();
      if (reason.length < 10)
        throw new BadRequestException(
          'Give the requester a reason of at least 10 characters',
        );
      const now = new Date();
      await this.endCycle(db, ticket, user.id, 'DECLINED', now, undefined, {
        category: dto.category,
        reason,
      });
      const result = await db.ticket.update({
        where: { id: ticketId },
        data: {
          status: 'DECLINED',
          ...(ticket.status === TicketStatus.WAITING_FOR_EMPLOYEE
            ? resumeAfterWaiting(ticket, now)
            : {}),
          // The decision, with its reason, is the requester's answer.
          ...(!ticket.firstRespondedAt ? { firstRespondedAt: now } : {}),
          waitingSince: null,
        },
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
      await notifyApproversOfSupportDecline(db, ticketId, user.id);
      return result;
    });
  }

  reopen(
    ticketId: number,
    user: TicketAuthorizationUser,
    dto: ReopenTicketDto,
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      this.authorization.assertCanReopen(user, ticket);
      const previous = this.currentCycle(ticket);
      const manager =
        ticket.assignedManagerId === null
          ? null
          : await lockUser(db, ticket.assignedManagerId);
      let intake =
        !manager ||
        manager.status !== 'ACTIVE' ||
        !manager.activatedAt ||
        manager.role !== UserRole.MANAGER;
      let agentId = ticket.assignedAgentId;
      if (!intake) {
        const team =
          ticket.assignedTeamId === null
            ? null
            : await db.team.findUnique({
                where: { id: ticket.assignedTeamId },
              });
        if (!team || team.archivedAt) {
          if (!dto.returnToIntake)
            throw new ConflictException(
              'Invalid legacy team; explicitly request returnToIntake',
            );
          intake = true;
        } else if (agentId !== null) {
          const agent = await lockUser(db, agentId);
          if (
            !agent ||
            agent.status !== 'ACTIVE' ||
            !agent.activatedAt ||
            agent.role !== UserRole.AGENT
          )
            agentId = null;
          else {
            const member = await db.teamMember.findUnique({
              where: { teamId_userId: { teamId: team.id, userId: agentId } },
            });
            if (!agent || agent.role !== UserRole.AGENT || !member) {
              if (!dto.returnToIntake)
                throw new ConflictException(
                  'Invalid legacy agent; explicitly request returnToIntake',
                );
              intake = true;
            }
          }
        }
      }
      if (dto.returnToIntake && !intake)
        throw new BadRequestException(
          'Intake restart is reserved for invalid historical routing',
        );
      const now = new Date();
      await db.ticketRating.updateMany({
        where: { ticketId, clearedAt: null },
        data: { clearedAt: now },
      });
      await db.ticketWorkCycle.create({
        data: {
          ticketId,
          sequenceNumber: previous.sequenceNumber + 1,
          type: 'REOPENED',
          startedAt: now,
          startedById: user.id,
          startReason: dto.reason,
          startDisposition: intake ? 'RETURN_TO_INTAKE' : 'CONTINUE',
        },
      });
      const result = await db.ticket.update({
        where: { id: ticketId },
        data: {
          status: intake ? 'NEW' : 'IN_PROGRESS',
          resolvedAt: null,
          closedAt: null,
          waitingSince: null,
          // A reopened ticket gets a fresh resolution target.
          slaPausedMinutes: 0,
          ...(() => {
            const due = dueTimes({
              ...ticket,
              resolutionClockStartedAt: now,
              slaPausedMinutes: 0,
            });
            return {
              resolutionClockStartedAt: now,
              resolutionDueAt: due.resolutionDueAt,
              resolutionWarnAt: due.resolutionWarnAt,
            };
          })(),
          assignedManagerId: intake ? null : ticket.assignedManagerId,
          assignedTeamId: intake ? null : ticket.assignedTeamId,
          assignedAgentId: intake ? null : agentId,
        },
      });
      const recipients =
        ticket.requesterId === user.id
          ? await supportRecipients(db, ticketId, false)
          : [ticket.requesterId];
      await notify(db, recipients, {
        type: 'REOPENED',
        actorUserId: user.id,
        ticketId,
      });
      await notifyWatchers(db, {
        type: 'REOPENED',
        actorUserId: user.id,
        ticketId,
        requesterId: ticket.requesterId,
      });
      return result;
    });
  }

  private async requireCategory(id: number, db: Database = this.prisma) {
    await db.$queryRaw`SELECT id FROM "TicketCategory" WHERE id = ${id} FOR SHARE`;
    const category = await db.ticketCategory.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('Ticket category not found');
    if (category.archivedAt)
      throw new ConflictException('Ticket category is archived');
    return category;
  }

  private async requireRegions(ids: number[], db: Database = this.prisma) {
    if (ids.length)
      await db.$queryRaw(
        Prisma.sql`SELECT id FROM "Region" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE`,
      );
    const regions = await db.region.findMany({
      where: { id: { in: ids }, archivedAt: null },
      select: { id: true },
    });
    if (regions.length !== new Set(ids).size)
      throw new NotFoundException('One or more regions not found');
  }

  private async requireDepartments(ids: number[], db: Database = this.prisma) {
    if (ids.length)
      await db.$queryRaw(
        Prisma.sql`SELECT id FROM "Department" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE`,
      );
    const departments = await db.department.findMany({
      where: { id: { in: ids }, archivedAt: null },
      select: { id: true },
    });
    if (departments.length !== new Set(ids).size)
      throw new NotFoundException('One or more departments not found');
  }

  private async requireTags(ids: number[], db: Database = this.prisma) {
    this.rejectDuplicateTags(ids);
    if (ids.length)
      await db.$queryRaw(
        Prisma.sql`SELECT id FROM "TicketTag" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE`,
      );
    const tags = await db.ticketTag.findMany({
      where: { id: { in: ids }, archivedAt: null },
      select: { id: true },
    });
    if (tags.length !== new Set(ids).size)
      throw new NotFoundException('One or more ticket tags not found');
  }

  private rejectDuplicateTags(ids: number[]) {
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('Duplicate tag IDs are not allowed');
  }

  private validateScope(all: boolean, ids: number[], label: string) {
    if (all && ids.length > 0) {
      throw new BadRequestException(
        `All ${label} cannot be combined with selected ${label}`,
      );
    }
    if (!all && ids.length === 0) {
      throw new BadRequestException(
        `Select at least one affected ${label} or set all${label[0].toUpperCase()}${label.slice(1)} to true`,
      );
    }
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException(
        `Duplicate affected ${label} are not allowed`,
      );
    }
  }
}
