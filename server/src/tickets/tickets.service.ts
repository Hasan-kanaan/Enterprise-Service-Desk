import { createHash, randomUUID } from 'node:crypto';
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
import { TakeTicketDto } from './dto/take-ticket.dto';
import { CreateSubtaskDto } from './dto/create-subtask.dto';
import { UpdateSubtaskDto } from './dto/update-subtask.dto';
import {
  CreateTicketDto,
  TICKET_DESCRIPTION_MAX,
  TICKET_DESCRIPTION_MESSAGE,
  TICKET_DESCRIPTION_TEXT,
} from './dto/create-ticket.dto';
import { UpdateTicketDto } from './dto/update-ticket.dto';
import {
  notify,
  notifyTeam,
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
import {
  answerChanges,
  keepOnlyOwnChanges,
  namesText,
  refuseConflicts,
  sameScope,
  type EditedTicket,
  type RecordedChange,
} from './ticket-edits';
import { isStaffRole } from './ticket-access';
import {
  NOT_IN_TEAM_MESSAGE,
  allTeamIds,
  backToNew,
  helpingSubtasksSelect,
  holdTeamManagers,
  isInTeam,
  ownTeams,
  setEventReason,
  teamManagersSelect,
} from './ticket-ownership';
import { dueTimes, resumeAfterWaiting } from './sla';
import {
  NOT_MERGED,
  releaseFollowers,
  resolveFollowers,
} from './links/merged-tickets';
import { openSubtasks, refuseOpenSubtasks } from './open-subtasks';
import { runtimeSettings } from '../settings/runtime-settings';

type Database = Prisma.TransactionClient;
const ticketInclude = {
  assignedTeam: { select: teamManagersSelect },
  workCycles: {
    orderBy: { sequenceNumber: 'desc' },
    take: 1,
    include: { subtasks: helpingSubtasksSelect },
  },
  affectedRegions: true,
  affectedDepartments: true,
} satisfies Prisma.TicketInclude;
type EditableTicket = Prisma.TicketGetPayload<{
  include: typeof ticketInclude;
}>;

const CREATE_TIMEOUT_MS = 10_000;
const CREATE_ATTEMPTS = 5;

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
    // The assistant's confirm calls this without the HTTP pipe.
    if (
      typeof dto.description !== 'string' ||
      dto.description.length > TICKET_DESCRIPTION_MAX ||
      !TICKET_DESCRIPTION_TEXT.test(dto.description)
    )
      throw new BadRequestException(
        dto.description?.length > TICKET_DESCRIPTION_MAX
          ? `description must be shorter than or equal to ${TICKET_DESCRIPTION_MAX} characters`
          : TICKET_DESCRIPTION_MESSAGE,
      );

    const allRegions = dto.allRegions ?? false;
    const allDepartments = dto.allDepartments ?? false;
    this.validateScope(allRegions, dto.affectedRegionIds, 'regions');
    this.validateScope(
      allDepartments,
      dto.affectedDepartmentIds,
      'departments',
    );
    if (dto.tagIds?.length) this.assertCanTag(user);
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
      const result = await serializable(
        this.prisma,
        async (db) => {
          created = false;
          await this.routing.waitForTurn(db);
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
          const assignedTeamId = pending
            ? null
            : await this.routing.assignTeam(
                db,
                dto.categoryId,
                allRegions ? [] : dto.affectedRegionIds,
              );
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
              assignedTeamId,
              assignedAgentId: null,
              status: pending
                ? TicketStatus.PENDING_APPROVAL
                : TicketStatus.NEW,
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
            await recordApproval(
              db,
              ticket.id,
              approvalRule,
              plan,
              user.id,
              now,
            );
          await notifyTeam(db, assignedTeamId, {
            type: 'TICKET_REACHED_TEAM',
            actorUserId: user.id,
            ticketId: ticket.id,
          });
          created = true;
          return ticket;
        },
        { timeoutMs: CREATE_TIMEOUT_MS, attempts: CREATE_ATTEMPTS },
      );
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
    const change = async (db: Database, ticket: EditableTicket) => {
      this.authorization.assertCanMutateTicket(user, ticket);
      if (dto.priority !== undefined && dto.priority !== ticket.priority)
        await this.holdManagers(db, user, ticket);
      const edited = await this.editedTicket(db, ticket);
      if (dto.base) {
        const { own, conflicts } = keepOnlyOwnChanges(edited, dto);
        if (own.priority && own.priority !== ticket.priority)
          this.authorization.assertCanSetPriority(user, ticket);
        if (conflicts.length) await refuseConflicts(db, edited, conflicts);
        if (!Object.keys(own).length) return ticket;
        dto = own;
      } else this.assertExpectedVersion(ticket, dto.expectedUpdatedAt);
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
      if (approvalRule && !this.authorization.isSupport(user))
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
      const changes: RecordedChange[] = [];
      if (categoryChanged || dto.formAnswers !== undefined)
        changes.push(
          ...(await this.updateFormAnswers(
            db,
            ticket,
            user.id,
            categoryChanged ? dto.categoryId! : null,
            dto.formVersionId,
            dto.formAnswers,
          )),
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
        if (
          !sameScope(
            { all: false, ids: dto.tagIds },
            { all: false, ids: edited.tagIds },
          )
        )
          this.assertCanTag(user);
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
      changes.unshift(
        ...(await this.detailChanges(db, edited, {
          title: dto.title ?? ticket.title,
          description: dto.description ?? ticket.description,
          categoryId: dto.categoryId ?? ticket.categoryId,
          regions: { all: allRegions, ids: regionIds },
          departments: { all: allDepartments, ids: departmentIds },
          tagIds: dto.tagIds ?? edited.tagIds,
        })),
      );
      if (changes.length)
        await db.ticketChange.createMany({
          data: changes.reverse().map((change) => ({
            ...change,
            ticketId,
            changedById: user.id,
          })),
        });
      const updated = await db.ticket.update({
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
      if (!categoryChanged) return updated;
      const teamId = await this.routing.teamAfterCategoryChange(
        db,
        ticket.assignedTeamId,
        dto.categoryId!,
        allRegions ? [] : regionIds,
      );
      if (teamId === ticket.assignedTeamId) return updated;
      const { before, after } = changes.find(
        ({ field }) => field === 'CATEGORY',
      )!;
      return this.giveTo(
        db,
        { ...ticket, ...updated },
        user,
        teamId,
        null,
        `Category changed from ${before} to ${after}`,
      );
    };
    return this.withTicket(
      ticketId,
      user,
      change,
      dto.categoryId === undefined
        ? undefined
        : (db) => this.routing.waitForTurn(db),
    );
  }

  private async editedTicket(
    db: Database,
    ticket: EditableTicket,
  ): Promise<EditedTicket> {
    const tags = await db.ticketTagOnTicket.findMany({
      where: { ticketId: ticket.id },
      select: { tagId: true },
    });
    const form = await db.ticketFormSubmission.findFirst({
      where: { ticketId: ticket.id, supersededAt: null },
      select: { answers: true, formVersion: { select: { fields: true } } },
    });
    return {
      id: ticket.id,
      title: ticket.title,
      description: ticket.description,
      categoryId: ticket.categoryId,
      priority: ticket.priority,
      regions: {
        all: ticket.allRegions,
        ids: ticket.affectedRegions.map(({ regionId }) => regionId),
      },
      departments: {
        all: ticket.allDepartments,
        ids: ticket.affectedDepartments.map(({ departmentId }) => departmentId),
      },
      tagIds: tags.map(({ tagId }) => tagId),
      form: form
        ? {
            fields: storedFields(form.formVersion.fields),
            answers: form.answers as FormAnswers,
          }
        : null,
    };
  }

  private async detailChanges(
    db: Database,
    before: EditedTicket,
    after: Omit<EditedTicket, 'id' | 'priority' | 'form'>,
  ): Promise<RecordedChange[]> {
    const changes: RecordedChange[] = [];
    if (after.title !== before.title)
      changes.push({
        field: 'TITLE',
        before: before.title,
        after: after.title,
      });
    if (after.description !== before.description)
      changes.push({
        field: 'DESCRIPTION',
        before: before.description,
        after: after.description,
      });
    const select = { id: true, name: true } as const;
    const names = (rows: { id: number; name: string }[]) =>
      new Map(rows.map(({ id, name }) => [id, name]));
    if (after.categoryId !== before.categoryId) {
      const categories = names(
        await db.ticketCategory.findMany({
          where: { id: { in: [before.categoryId, after.categoryId] } },
          select,
        }),
      );
      changes.push({
        field: 'CATEGORY',
        before: categories.get(before.categoryId) ?? null,
        after: categories.get(after.categoryId) ?? null,
      });
    }
    if (!sameScope(before.regions, after.regions)) {
      const regions = names(
        await db.region.findMany({
          where: { id: { in: [...before.regions.ids, ...after.regions.ids] } },
          select,
        }),
      );
      changes.push({
        field: 'REGIONS',
        before: namesText(before.regions, regions, 'All regions'),
        after: namesText(after.regions, regions, 'All regions'),
      });
    }
    if (!sameScope(before.departments, after.departments)) {
      const departments = names(
        await db.department.findMany({
          where: {
            id: { in: [...before.departments.ids, ...after.departments.ids] },
          },
          select,
        }),
      );
      changes.push({
        field: 'DEPARTMENTS',
        before: namesText(before.departments, departments, 'All departments'),
        after: namesText(after.departments, departments, 'All departments'),
      });
    }
    const beforeTags = { all: false, ids: before.tagIds };
    const afterTags = { all: false, ids: after.tagIds };
    if (!sameScope(beforeTags, afterTags)) {
      const tags = names(
        await db.ticketTag.findMany({
          where: { id: { in: [...before.tagIds, ...after.tagIds] } },
          select,
        }),
      );
      changes.push({
        field: 'TAGS',
        before: namesText(beforeTags, tags, ''),
        after: namesText(afterTags, tags, ''),
      });
    }
    return changes;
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
  ): Promise<RecordedChange[]> {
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
      return [];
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
    if (!next || newCategoryId !== null) return [];
    const { fields } = await db.categoryFormVersion.findUniqueOrThrow({
      where: { id: next.formVersionId },
      select: { fields: true },
    });
    return answerChanges(
      storedFields(fields),
      (current?.answers ?? {}) as FormAnswers,
      next.answers,
    );
  }

  async assign(
    ticketId: number,
    user: TicketAuthorizationUser,
    dto: AssignTicketDto,
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      this.authorization.assertCanWork(user, ticket);
      if (dto.expectedTeamId !== undefined || dto.expectedAgentId !== undefined)
        this.assertExpectedAssignment(ticket, dto);
      else this.assertExpectedVersion(ticket, dto.expectedUpdatedAt);
      const teamId =
        dto.teamId === undefined ? ticket.assignedTeamId : dto.teamId;
      const agentId =
        dto.agentId !== undefined
          ? dto.agentId
          : teamId === ticket.assignedTeamId
            ? ticket.assignedAgentId
            : null;
      return this.giveTo(db, ticket, user, teamId, agentId, dto.reason);
    });
  }

  async take(
    ticketId: number,
    user: TicketAuthorizationUser,
    dto: TakeTicketDto,
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      this.authorization.assertCanWork(user, ticket);
      if (ticket.assignedAgentId !== null)
        throw new ConflictException(
          this.alreadyTaken(
            'ticket',
            user.id,
            ticket.assignedAgentId,
            await db.user.findUnique({
              where: { id: ticket.assignedAgentId },
              select: { displayName: true },
            }),
          ),
        );
      const teams = await ownTeams(db, user);
      return this.giveTo(
        db,
        ticket,
        user,
        this.teamForTaking(ticket, teams, dto.teamId),
        user.id,
        dto.reason,
      );
    });
  }

  private teamForTaking(
    ticket: EditableTicket,
    teams: { id: number }[],
    chosen: number | undefined,
  ) {
    const mine = (id: number) => teams.some((team) => team.id === id);
    if (chosen !== undefined) {
      if (!mine(chosen))
        throw new BadRequestException('Choose one of your own teams');
      return chosen;
    }
    if (ticket.assignedTeamId !== null && mine(ticket.assignedTeamId))
      return ticket.assignedTeamId;
    if (!teams.length)
      throw new BadRequestException(
        "You aren't in a team yet, so you can't take tickets",
      );
    if (teams.length > 1)
      throw new BadRequestException(
        'Choose which of your teams gets this ticket',
      );
    return teams[0].id;
  }

  private async giveTo(
    db: Database,
    ticket: EditableTicket,
    user: TicketAuthorizationUser,
    teamId: number | null,
    agentId: number | null,
    reason: string | undefined,
  ) {
    const ticketId = ticket.id;
    const moved = teamId !== ticket.assignedTeamId;
    const changedAgent = agentId !== ticket.assignedAgentId;
    if (!moved && !changedAgent) return ticket;
    if (moved && ticket.assignedTeamId !== null && !reason)
      throw new BadRequestException(
        'Say why you are changing the team of this ticket',
      );
    await this.validateAssignment(db, teamId, agentId);
    await setEventReason(db, reason);
    const result = await db.ticket.update({
      where: { id: ticketId },
      data: {
        ...(agentId === null
          ? backToNew(ticket, new Date())
          : {
              assignedAgentId: agentId,
              status:
                ticket.status === TicketStatus.NEW
                  ? TicketStatus.ASSIGNED
                  : ticket.status,
            }),
        assignedTeamId: teamId,
      },
    });
    const event = { actorUserId: user.id, ticketId };
    if (changedAgent) {
      await notify(db, [ticket.assignedAgentId], {
        ...event,
        type: 'PRIMARY_AGENT_UNASSIGNED',
      });
      await notify(db, [agentId], { ...event, type: 'PRIMARY_AGENT_ASSIGNED' });
    }
    if (moved)
      await notifyTeam(
        db,
        teamId,
        { ...event, type: 'TICKET_REACHED_TEAM' },
        agentId,
      );
    return result;
  }

  async updateStatus(
    ticketId: number,
    user: TicketAuthorizationUser,
    status: TicketStatus,
    resolutionSummary?: string,
    expectedUpdatedAt?: string,
    expectedStatus?: TicketStatus,
    options: {
      message?: string;
      messageId?: number;
      openSubtasksConfirmed?: boolean;
    } = {},
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      this.assertExpectedStatus(ticket, expectedStatus, expectedUpdatedAt);
      if (status === TicketStatus.CLOSED)
        await this.holdManagers(db, user, ticket);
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
      const message = options.message?.trim();
      const explains =
        status === TicketStatus.WAITING_FOR_EMPLOYEE ||
        status === TicketStatus.BLOCKED;
      if (!explains && message)
        throw new BadRequestException(
          'A message is only accepted when waiting for the employee or blocked',
        );
      if (status === TicketStatus.RESOLVED && !options.openSubtasksConfirmed)
        await this.refuseOpenSubtasks(db, ticket);
      const now = new Date();
      if (explains)
        await this.explainToRequester(db, ticket, user.id, now, status, {
          message,
          messageId: options.messageId,
        });
      if (status === TicketStatus.RESOLVED)
        await this.endCycle(
          db,
          ticket,
          user.id,
          'RESOLVED',
          now,
          resolutionSummary,
        );
      const told =
        status === TicketStatus.CLOSED && ticket.requesterId === user.id
          ? await supportRecipients(db, ticketId)
          : [];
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
      if (status === TicketStatus.RESOLVED)
        await setEventReason(db, resolutionSummary);
      const result = await db.ticket.update({
        where: { id: ticketId },
        data: {
          status,
          // Waiting on the requester pauses the resolution clock.
          ...(leavesWaiting ? resumeAfterWaiting(ticket, now) : {}),
          ...((status === TicketStatus.RESOLVED || message) &&
          !ticket.firstRespondedAt
            ? { firstRespondedAt: now }
            : {}),
          waitingSince:
            status === TicketStatus.WAITING_FOR_EMPLOYEE ? now : null,
          ...(status === TicketStatus.RESOLVED ? { resolvedAt: now } : {}),
          ...(status === TicketStatus.CLOSED ? { closedAt: now } : {}),
        },
      });
      if (status === TicketStatus.RESOLVED)
        await resolveFollowers(
          db,
          { id: ticketId, cycleId: this.currentCycle(ticket).id },
          user.id,
          resolutionSummary!,
          now,
        );
      if (status === TicketStatus.CLOSED && ticket.requesterId === user.id)
        await this.tellSupportAndFollowers(
          db,
          ticket,
          'REQUESTER_CLOSED',
          told,
        );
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

  private async explainToRequester(
    db: Database,
    ticket: EditableTicket,
    actorId: number,
    now: Date,
    status: 'WAITING_FOR_EMPLOYEE' | 'BLOCKED',
    reply: { message?: string; messageId?: number },
  ) {
    const cycleId = this.currentCycle(ticket).id;
    if (reply.message) {
      const written = await db.ticketMessage.create({
        data: {
          ticketId: ticket.id,
          createdInCycleId: cycleId,
          authorId: actorId,
          content: reply.message,
          createdAt: now,
          clientRequestId: randomUUID(),
          creationHash: createHash('sha256')
            .update(JSON.stringify([ticket.id, cycleId, reply.message, status]))
            .digest('hex'),
        },
        select: { id: true },
      });
      await setEventReason(db, reply.message, written.id);
      if (status === TicketStatus.BLOCKED) {
        const event = {
          type: 'SUPPORT_MESSAGE',
          actorUserId: actorId,
          ticketId: ticket.id,
        } as const;
        await notify(db, [ticket.requesterId], event);
        await notifyWatchers(db, { ...event, requesterId: ticket.requesterId });
      }
      return;
    }
    const sent =
      reply.messageId === undefined
        ? null
        : await db.ticketMessage.findFirst({
            where: {
              id: reply.messageId,
              ticketId: ticket.id,
              createdInCycleId: cycleId,
              authorId: actorId,
              deletedAt: null,
            },
            select: { id: true, content: true, createdAt: true },
          });
    if (!sent)
      throw new BadRequestException(
        status === TicketStatus.BLOCKED
          ? 'Write why the ticket is blocked'
          : 'Write what you need from the employee',
      );
    await setEventReason(db, sent.content, sent.id);
    if (status === TicketStatus.BLOCKED) return;
    await db.notification.deleteMany({
      where: {
        ticketId: ticket.id,
        actorUserId: actorId,
        type: 'SUPPORT_MESSAGE',
        readAt: null,
        createdAt: { gte: sent.createdAt },
        OR: [{ email: null }, { email: { status: 'PENDING' } }],
      },
    });
  }

  private async refuseOpenSubtasks(db: Database, ticket: EditableTicket) {
    const open = await openSubtasks(db, this.currentCycle(ticket).id);
    if (open.length) refuseOpenSubtasks(open);
  }

  async createSubtask(
    ticketId: number,
    user: TicketAuthorizationUser,
    dto: CreateSubtaskDto,
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      const assignedTeamId = dto.assignedTeamId ?? null;
      const assignedAgentId = dto.assignedAgentId ?? null;
      this.authorization.assertCanWork(user, ticket);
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
      await this.tellAboutSubtask(
        db,
        {
          id: result.id,
          ticketId,
          assignedTeamId: null,
          assignedAgentId: null,
        },
        result,
        user.id,
      );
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
      });
      if (!subtask) throw new NotFoundException('Subtask not found');
      if (subtask.createdInCycleId !== this.currentCycle(ticket).id)
        throw new ConflictException(
          'This subtask belongs to finished work, so it can no longer be changed',
        );
      this.authorization.assertCanWork(user, ticket);
      const finished =
        subtask.status === SubtaskStatus.COMPLETED ||
        subtask.status === SubtaskStatus.CANCELLED;
      const reopening =
        finished && dto.status !== undefined && dto.status !== subtask.status;
      if (
        finished &&
        ((dto.title !== undefined && dto.title !== subtask.title) ||
          (dto.description !== undefined &&
            dto.description !== subtask.description))
      )
        throw new ConflictException(
          'A finished subtask keeps its title and description. Reopen it first.',
        );
      if (reopening && !dto.reopenReason)
        throw new BadRequestException('Say why you are reopening this subtask');
      if (!reopening && dto.reopenReason !== undefined)
        throw new BadRequestException(
          'A reopening reason is only accepted when reopening',
        );
      const assignedTeamId =
        dto.assignedTeamId === undefined
          ? subtask.assignedTeamId
          : dto.assignedTeamId;
      const assignedAgentId =
        dto.assignedAgentId === undefined
          ? assignedTeamId === subtask.assignedTeamId
            ? subtask.assignedAgentId
            : null
          : dto.assignedAgentId;
      if (dto.assignedTeamId !== undefined || dto.assignedAgentId !== undefined)
        await this.validateAssignment(db, assignedTeamId, assignedAgentId);
      if (dto.status === 'TODO' || dto.status === 'IN_PROGRESS')
        await this.validateAssignment(db, assignedTeamId, assignedAgentId);
      if (reopening)
        await db.subtaskReopening.create({
          data: {
            subtaskId,
            reason: dto.reopenReason,
            previousStatus: subtask.status,
            completedAt: subtask.completedAt,
            completedById: subtask.completedById,
            reopenedById: user.id,
          },
        });
      if (reopening) await setEventReason(db, dto.reopenReason);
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
      await this.tellAboutSubtask(db, subtask, result, user.id);
      return result;
    });
  }

  async takeSubtask(subtaskId: number, user: TicketAuthorizationUser) {
    this.authorization.assertServiceDeskUser(user);
    const parent = await this.prisma.subtask.findUnique({
      where: { id: subtaskId },
      select: { ticketId: true },
    });
    if (!parent) throw new NotFoundException('Subtask not found');
    return this.withTicket(parent.ticketId, user, async (db, ticket) => {
      const subtask = await db.subtask.findUnique({
        where: { id: subtaskId },
        include: { assignedAgent: { select: { displayName: true } } },
      });
      if (!subtask) throw new NotFoundException('Subtask not found');
      if (subtask.createdInCycleId !== this.currentCycle(ticket).id)
        throw new ConflictException(
          'This subtask belongs to finished work, so it can no longer be changed',
        );
      this.authorization.assertCanWork(user, ticket);
      if (
        subtask.status === SubtaskStatus.COMPLETED ||
        subtask.status === SubtaskStatus.CANCELLED
      )
        throw new ConflictException('This subtask is already finished');
      if (subtask.assignedAgentId !== null)
        throw new ConflictException(
          this.alreadyTaken(
            'subtask',
            user.id,
            subtask.assignedAgentId,
            subtask.assignedAgent,
          ),
        );
      if (subtask.assignedTeamId === null)
        throw new ConflictException('Choose a team for this subtask first');
      if (!(await isInTeam(db, subtask.assignedTeamId, user.id)))
        throw new ForbiddenException(
          "Only people in the subtask's team can take it",
        );
      const result = await db.subtask.update({
        where: { id: subtaskId },
        data: { assignedAgentId: user.id },
      });
      return result;
    });
  }

  private async tellAboutSubtask(
    db: Database,
    before: {
      id: number;
      ticketId: number;
      assignedTeamId: number | null;
      assignedAgentId: number | null;
    },
    after: { assignedTeamId: number | null; assignedAgentId: number | null },
    actorUserId: number,
  ) {
    const event = {
      actorUserId,
      ticketId: before.ticketId,
      subtaskId: before.id,
    };
    if (after.assignedAgentId !== before.assignedAgentId) {
      await notify(db, [before.assignedAgentId], {
        ...event,
        type: 'SUBTASK_UNASSIGNED',
      });
      await notify(db, [after.assignedAgentId], {
        ...event,
        type: 'SUBTASK_ASSIGNED',
      });
    }
    if (
      after.assignedAgentId === null &&
      after.assignedTeamId !== before.assignedTeamId
    )
      await notifyTeam(db, after.assignedTeamId, {
        ...event,
        type: 'SUBTASK_REACHED_TEAM',
      });
  }

  private async tellSupportAndFollowers(
    db: Database,
    ticket: EditableTicket,
    type: 'REQUESTER_CANCELLED' | 'REQUESTER_CLOSED',
    support: number[],
  ) {
    const event = {
      type,
      actorUserId: ticket.requesterId,
      ticketId: ticket.id,
    };
    await notify(db, support, event);
    const followers = await db.ticketWatcher.findMany({
      where: { ticketId: ticket.id, userId: { notIn: support } },
      select: { userId: true },
    });
    await notify(
      db,
      followers.map(({ userId }) => userId),
      { ...event, watching: true },
    );
  }

  private alreadyTaken(
    what: 'ticket' | 'subtask',
    userId: number,
    agentId: number,
    agent: { displayName: string } | null,
  ) {
    return agentId === userId
      ? `You already have this ${what}`
      : `${agent?.displayName ?? 'Someone else'} already has this ${what}`;
  }

  private assertCanTag(user: TicketAuthorizationUser) {
    if (!isStaffRole(user.role))
      throw new ForbiddenException('Only the support team can tag requests');
  }

  private assertExpectedStatus(
    ticket: EditableTicket,
    status?: TicketStatus,
    updatedAt?: string,
  ) {
    if (status === undefined) this.assertExpectedVersion(ticket, updatedAt);
    else if (ticket.status !== status)
      throw new ConflictException(
        'Someone else changed the status while this was open. Reload the ticket to see it.',
      );
  }

  private assertExpectedAssignment(
    ticket: EditableTicket,
    expected: AssignTicketDto,
  ) {
    if (
      (expected.expectedTeamId !== undefined &&
        ticket.assignedTeamId !== expected.expectedTeamId) ||
      (expected.expectedAgentId !== undefined &&
        ticket.assignedAgentId !== expected.expectedAgentId)
    )
      throw new ConflictException(
        'Someone else changed the team or agent while this was open. Reload the ticket to see it.',
      );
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
          'Choose a team before you choose an agent',
        );
      return;
    }
    await this.requireActiveTeam(db, teamId);
    if (agentId !== null) {
      const agent = await lockUser(db, agentId);
      if (!agent || agent.status !== 'ACTIVE' || !agent.activatedAt)
        throw new BadRequestException('Assigned agent must be active');
      if (!(await isInTeam(db, teamId, agentId)))
        throw new BadRequestException(NOT_IN_TEAM_MESSAGE);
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
    first?: (db: Database) => Promise<void>,
  ): Promise<T> {
    this.authorization.assertServiceDeskUser(user);
    return serializable(
      this.prisma,
      async (db) => {
        await first?.(db);
        const rows = await db.$queryRaw<
          Array<{ id: number }>
        >`SELECT id FROM "Ticket" WHERE id = ${id} FOR UPDATE`;
        if (rows.length === 0) throw new NotFoundException('Ticket not found');
        await requireActiveActor(db, user);
        const ticket = await db.ticket.findUniqueOrThrow({
          where: { id },
          include: ticketInclude,
        });
        await this.assertKnownTicket(db, ticket, user);
        return action(db, ticket);
      },
      { retry: true },
    );
  }

  private async assertKnownTicket(
    db: Database,
    ticket: EditableTicket,
    user: TicketAuthorizationUser,
  ) {
    if (user.role !== UserRole.EMPLOYEE || ticket.requesterId === user.id)
      return;
    const watching = await db.ticketWatcher.findUnique({
      where: { ticketId_userId: { ticketId: ticket.id, userId: user.id } },
      select: { ticketId: true },
    });
    if (!watching) throw new NotFoundException('Ticket not found');
  }

  private async holdManagers(
    db: Database,
    user: TicketAuthorizationUser,
    ticket: EditableTicket,
  ) {
    if (user.role === UserRole.MANAGER)
      await holdTeamManagers(db, allTeamIds(ticket));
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
      const told = await supportRecipients(db, ticketId);
      await this.endCycle(db, ticket, user.id, 'CANCELLED', now);
      if (ticket.status === TicketStatus.PENDING_APPROVAL)
        await withdrawApproval(db, ticketId, user.id, now);
      const result = await db.ticket.update({
        where: { id: ticketId },
        data: { status: 'CANCELLED' },
      });
      await releaseFollowers(
        db,
        ticketId,
        `Ticket #${ticketId} was cancelled.`,
        user.id,
        now,
      );
      await this.tellSupportAndFollowers(
        db,
        ticket,
        'REQUESTER_CANCELLED',
        told,
      );
      return result;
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
      this.assertExpectedStatus(
        ticket,
        dto.expectedStatus,
        dto.expectedUpdatedAt,
      );
      await this.holdManagers(db, user, ticket);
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
      await setEventReason(db, reason);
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
      await releaseFollowers(
        db,
        ticketId,
        `Ticket #${ticketId} was declined.`,
        user.id,
        now,
      );
      return result;
    });
  }

  reopen(
    ticketId: number,
    user: TicketAuthorizationUser,
    dto: ReopenTicketDto,
  ) {
    return this.withTicket(ticketId, user, async (db, ticket) => {
      await this.holdManagers(db, user, ticket);
      this.authorization.assertCanReopen(user, ticket);
      const previous = this.currentCycle(ticket);
      const team =
        ticket.assignedTeamId === null
          ? null
          : await db.team.findFirst({
              where: { id: ticket.assignedTeamId, archivedAt: null },
              select: { id: true },
            });
      const teamId = team?.id ?? null;
      const agentId =
        teamId !== null &&
        ticket.assignedAgentId !== null &&
        (await isInTeam(db, teamId, ticket.assignedAgentId))
          ? ticket.assignedAgentId
          : null;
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
          startDisposition: teamId === null ? 'RETURN_TO_INTAKE' : 'CONTINUE',
        },
      });
      await setEventReason(db, dto.reason);
      const result = await db.ticket.update({
        where: { id: ticketId },
        data: {
          status: agentId === null ? 'NEW' : 'IN_PROGRESS',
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
          assignedTeamId: teamId,
          assignedAgentId: agentId,
          ...NOT_MERGED,
        },
      });
      const recipients =
        ticket.requesterId === user.id
          ? await supportRecipients(db, ticketId)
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
