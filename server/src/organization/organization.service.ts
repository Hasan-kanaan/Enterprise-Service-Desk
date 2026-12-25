import { handBackArticles } from '../help/ticket-articles';
import { manageableRoles } from '../users/account-authority';
import { realPersonWhere } from '../privacy/anonymize';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, TeamScope, UserRole } from '../../generated/prisma/client';
import { NumberedListQuery, paged, pageWindow } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import {
  lockChangeableUser,
  operationalStatuses,
  requireActiveActor,
  serializable,
} from '../prisma/transactions';
import { notify } from '../notifications/notification-events';
import { backToNew } from '../tickets/ticket-ownership';
import { after, ListQuery, listPage, listWindow } from '../common/list-query';
import { CreateTeamDto } from './dto/create-team.dto';
import { parseIdList } from '../common/input/ids';
import { findNameClash } from '../common/input/name-clash';
import { ChangeTeamCoverageDto } from './dto/change-team-coverage.dto';

function parseFilterIds(value?: string) {
  return parseIdList(value, 'Filter selection');
}

import { recordAudit, type AuditEntityType } from '../audit/audit';

const AUDIT_TYPES: Record<
  'region' | 'department' | 'specialty' | 'team',
  AuditEntityType
> = {
  region: 'Region',
  department: 'Department',
  specialty: 'Specialty',
  team: 'Team',
};

@Injectable()
export class OrganizationService {
  constructor(private readonly prisma: PrismaService) {}

  listRegions() {
    return this.prisma.region.findMany({ orderBy: { name: 'asc' } });
  }

  createRegion(name: string) {
    return this.createNamedEntity('region', name);
  }

  listDepartments() {
    return this.prisma.department.findMany({
      orderBy: { name: 'asc' },
      include: {
        head: { select: { id: true, displayName: true } },
        // Active people with it as their home department (QA m25: shown before archiving).
        _count: { select: { users: { where: { status: 'ACTIVE' } } } },
      },
    });
  }

  /**
   * The department head approves when a requester has no eligible line
   * manager. Any active, verified account may be chosen, admins included.
   */
  async setDepartmentHead(
    departmentId: number,
    userId: number | null,
    actor: { id: number; role: UserRole; sessionVersion?: number },
  ) {
    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, actor);
      await db.$queryRaw`SELECT id FROM "Department" WHERE id = ${departmentId} FOR UPDATE`;
      const department = await db.department.findUnique({
        where: { id: departmentId },
        include: { head: { select: { displayName: true } } },
      });
      if (!department) throw new NotFoundException('Department not found');
      const head =
        userId === null ? null : await lockChangeableUser(db, userId);
      if (userId !== null && !head)
        throw new NotFoundException('User not found');
      if (head && (head.status !== 'ACTIVE' || !head.activatedAt))
        throw new BadRequestException(
          'The department head must be an active account',
        );
      if (department.headUserId === userId)
        return this.department(db, departmentId);
      await db.department.update({
        where: { id: departmentId },
        data: { headUserId: userId },
      });
      await recordAudit(db, {
        action: 'department.head_changed',
        entityType: 'Department',
        entityId: departmentId,
        entityLabel: department.name,
        before: { head: department.head?.displayName ?? null },
        after: { head: head?.displayName ?? null },
        ...(userId === null ? {} : { details: { headUserId: userId } }),
      });
      return this.department(db, departmentId);
    });
  }

  private department(db: Prisma.TransactionClient, id: number) {
    return db.department.findUniqueOrThrow({
      where: { id },
      include: {
        head: { select: { id: true, displayName: true } },
        // Active people with it as their home department (QA m25: shown before archiving).
        _count: { select: { users: { where: { status: 'ACTIVE' } } } },
      },
    });
  }

  createDepartment(name: string) {
    return this.createNamedEntity('department', name);
  }

  listSpecialties() {
    return this.prisma.specialty.findMany({ orderBy: { name: 'asc' } });
  }

  createSpecialty(name: string) {
    return this.createNamedEntity('specialty', name);
  }

  listTeams() {
    return this.prisma.team.findMany({
      orderBy: { name: 'asc' },
      include: {
        region: true,
        managers: {
          orderBy: { assignedAt: 'asc' },
          include: {
            manager: { select: { id: true, displayName: true, role: true } },
          },
        },
        specialties: { include: { specialty: true } },
      },
    });
  }

  async listMembers(
    teamId: number,
    query: NumberedListQuery & {
      specialtyIds?: string;
      regionIds?: string;
      departmentIds?: string;
    },
  ) {
    await this.requireTeam(teamId);
    const { limit, position, search } = listWindow(query, false);
    const specialtyIds = parseFilterIds(query.specialtyIds);
    const regionIds = parseFilterIds(query.regionIds);
    const departmentIds = parseFilterIds(query.departmentIds);
    const where: Prisma.UserWhereInput = {
      AND: [
        { teamMemberships: { some: { teamId } } },
        search
          ? {
              OR: [
                { displayName: { contains: search, mode: 'insensitive' } },
                { email: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {},
        ...(specialtyIds.length
          ? [{ specialties: { some: { specialtyId: { in: specialtyIds } } } }]
          : []),
        ...(regionIds.length ? [{ regionId: { in: regionIds } }] : []),
        ...(departmentIds.length
          ? [{ departmentId: { in: departmentIds } }]
          : []),
      ],
    };
    const select = {
      id: true,
      displayName: true,
      email: true,
      role: true,
      status: true,
      region: { select: { id: true, name: true, archivedAt: true } },
      department: { select: { id: true, name: true, archivedAt: true } },
      specialties: {
        select: {
          specialty: { select: { id: true, name: true, archivedAt: true } },
        },
        orderBy: { specialty: { name: 'asc' } },
      },
    } satisfies Prisma.UserSelect;
    if (query.page !== undefined) {
      const { page, pageSize, skip, take } = pageWindow(query);
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.user.count({ where }),
        this.prisma.user.findMany({
          where,
          select,
          orderBy: { id: 'desc' },
          skip,
          take,
        }),
      ]);
      return paged(rows, total, { page, pageSize });
    }
    const rows = await this.prisma.user.findMany({
      where: { AND: [after(position), where] },
      select,
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
    return listPage(rows, limit, false);
  }

  async people(
    teamId: number,
    purpose: 'member' | 'manager',
    query: ListQuery & {
      specialtyIds?: string;
      regionIds?: string;
      departmentIds?: string;
    },
  ) {
    await this.requireActiveTeam(this.prisma, teamId);
    const {
      search,
      position,
      limit: requestedLimit,
    } = listWindow(query, false);
    const limit = Math.min(requestedLimit, 20);
    const specialtyIds = parseFilterIds(query.specialtyIds);
    const regionIds = parseFilterIds(query.regionIds);
    const departmentIds = parseFilterIds(query.departmentIds);
    const eligibility: Prisma.UserWhereInput =
      purpose === 'manager'
        ? { role: UserRole.MANAGER, managedTeams: { none: { teamId } } }
        : {
            role: UserRole.AGENT,
            teamMemberships: { none: { teamId } },
            ...(specialtyIds.length
              ? {
                  specialties: {
                    some: {
                      specialtyId: { in: specialtyIds },
                      specialty: { archivedAt: null },
                    },
                  },
                }
              : {}),
            ...(regionIds.length ? { regionId: { in: regionIds } } : {}),
            ...(departmentIds.length
              ? { departmentId: { in: departmentIds } }
              : {}),
          };
    const matching: Prisma.UserWhereInput = {
      ...realPersonWhere,
      status: 'ACTIVE',
      ...(search
        ? { displayName: { contains: search, mode: 'insensitive' } }
        : {}),
    };
    const pendingActivation = position
      ? 0
      : await this.prisma.user.count({
          where: { AND: [eligibility, matching, { activatedAt: null }] },
        });
    const rows = await this.prisma.user.findMany({
      where: {
        AND: [
          eligibility,
          after(position),
          matching,
          { activatedAt: { not: null } },
        ],
      },
      select: {
        id: true,
        displayName: true,
        department: { select: { id: true, name: true } },
        region: { select: { id: true, name: true } },
        specialties: {
          where: { specialty: { archivedAt: null } },
          select: { specialty: { select: { id: true, name: true } } },
          orderBy: { specialty: { name: 'asc' } },
        },
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
    return { ...listPage(rows, limit, false), pendingActivation };
  }

  async createTeam(data: CreateTeamDto) {
    if (data.scope === TeamScope.REGION && data.regionId === undefined) {
      throw new BadRequestException('Regional teams require a region');
    }

    if (data.scope === TeamScope.GLOBAL && data.regionId !== undefined) {
      throw new BadRequestException('Global teams cannot have a region');
    }

    try {
      return await serializable(this.prisma, async (db) => {
        const region =
          data.regionId !== undefined
            ? await this.requireRegion(data.regionId, db)
            : null;
        await this.assertNameFree(db, 'team', data.name, null);
        const team = await db.team.create({
          data: {
            name: data.name,
            scope: data.scope,
            regionId: data.regionId,
          },
        });
        await recordAudit(db, {
          action: 'team.created',
          entityType: 'Team',
          entityId: team.id,
          entityLabel: team.name,
          after: {
            name: team.name,
            scope: team.scope,
            region: region?.name ?? null,
          },
        });
        return team;
      });
    } catch (error) {
      // Team names are unique across all regions (QA m7).
      this.throwConflict(
        error,
        'A team with this name already exists. Team names must be unique across all regions.',
      );
      throw error;
    }
  }

  async changeTeamCoverage(
    id: number,
    change: ChangeTeamCoverageDto,
    actor: { id: number; role: UserRole; sessionVersion: number; sid: string },
  ) {
    if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN')
      throw new ForbiddenException('Organization administration required');
    if (
      (change.scope !== 'GLOBAL' && change.scope !== 'REGION') ||
      (change.scope === 'GLOBAL' && change.regionId != null) ||
      (change.scope === 'REGION' &&
        (!Number.isSafeInteger(change.regionId) ||
          (change.regionId ?? 0) < 1 ||
          (change.regionId ?? 0) > 2147483647))
    )
      throw new BadRequestException('Invalid team coverage');
    try {
      return await serializable(this.prisma, async (db) => {
        await requireActiveActor(db, actor);
        await db.$queryRaw`SELECT id FROM "UserSession" WHERE id = ${actor.sid} FOR SHARE`;
        if (
          !(await db.userSession.findFirst({
            where: { id: actor.sid, userId: actor.id, revokedAt: null },
            select: { id: true },
          }))
        )
          throw new UnauthorizedException(
            'Account or session is no longer active',
          );
        await db.$queryRaw`SELECT id FROM "Team" WHERE id = ${id} FOR UPDATE`;
        const team = await db.team.findUnique({ where: { id } });
        if (!team) throw new NotFoundException('Team not found');
        const regionId = change.scope === 'REGION' ? change.regionId! : null;
        const region =
          regionId !== null ? await this.requireRegion(regionId, db) : null;
        const previousRegion = team.regionId
          ? await db.region.findUnique({
              where: { id: team.regionId },
              select: { name: true },
            })
          : null;
        const updated = await db.team.update({
          where: { id },
          data: { scope: change.scope, regionId },
          select: {
            id: true,
            name: true,
            scope: true,
            regionId: true,
            archivedAt: true,
          },
        });
        await recordAudit(db, {
          action: 'team.coverage_changed',
          entityType: 'Team',
          entityId: id,
          entityLabel: team.name,
          before: { scope: team.scope, region: previousRegion?.name ?? null },
          after: { scope: updated.scope, region: region?.name ?? null },
        });
        return updated;
      });
    } catch (error) {
      this.throwConflict(
        error,
        'A team with this name and coverage already exists',
      );
      throw error;
    }
  }

  async addMember(
    teamId: number,
    userId: number,
    actor: { id: number; role: UserRole; sessionVersion?: number },
  ) {
    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, actor);
      const user = await this.requireActiveUser(db, userId, UserRole.AGENT);
      const team = await this.requireActiveTeam(db, teamId);
      try {
        const member = await db.teamMember.create({ data: { teamId, userId } });
        await recordAudit(db, {
          action: 'team.member_added',
          entityType: 'Team',
          entityId: teamId,
          entityLabel: team.name,
          details: { member: user.displayName, memberId: userId },
        });
        return member;
      } catch (error) {
        this.throwConflict(error, 'Agent is already a team member');
        throw error;
      }
    });
  }

  async removeMember(
    teamId: number,
    userId: number,
    actor: { id: number; role: UserRole; sessionVersion?: number },
  ) {
    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, actor);
      const user = await lockChangeableUser(db, userId);
      await db.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR UPDATE`;
      await db.$queryRaw`SELECT "teamId" FROM "TeamMember" WHERE "teamId" = ${teamId} AND "userId" = ${userId} FOR UPDATE`;
      const team = await db.team.findUnique({ where: { id: teamId } });
      if (!team) throw new NotFoundException('Team not found');
      const member = await db.teamMember.findUnique({
        where: { teamId_userId: { teamId, userId } },
      });
      if (!member) throw new NotFoundException('Team member not found');
      await this.releaseWork(db, teamId, userId, actor.id);
      await db.teamMember.delete({
        where: { teamId_userId: { teamId, userId } },
      });
      await handBackArticles(db, userId, teamId);
      await recordAudit(db, {
        action: 'team.member_removed',
        entityType: 'Team',
        entityId: teamId,
        entityLabel: team.name,
        details: { member: user?.displayName ?? null, memberId: userId },
      });
      return { message: 'Team member removed' };
    });
  }

  private async releaseWork(
    db: Prisma.TransactionClient,
    teamId: number,
    userId: number,
    actorId: number,
  ) {
    const tickets = await db.ticket.findMany({
      where: {
        status: { in: [...operationalStatuses] },
        OR: [
          { assignedTeamId: teamId, assignedAgentId: userId },
          {
            subtasks: {
              some: {
                assignedTeamId: teamId,
                assignedAgentId: userId,
                status: { in: ['TODO', 'IN_PROGRESS'] },
                createdInCycle: { outcome: null },
              },
            },
          },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const { id } of tickets) {
      await db.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${id} FOR UPDATE`;
      const ticket = await db.ticket.findUniqueOrThrow({
        where: { id },
      });
      if (!(operationalStatuses as readonly string[]).includes(ticket.status))
        continue;
      if (
        ticket.assignedTeamId === teamId &&
        ticket.assignedAgentId === userId
      ) {
        await db.ticket.update({
          where: { id },
          data: backToNew(ticket, new Date()),
        });
        await notify(db, [userId], {
          type: 'PRIMARY_AGENT_UNASSIGNED',
          actorUserId: actorId,
          ticketId: id,
        });
      }
      await this.releaseSubtasks(
        db,
        id,
        { assignedTeamId: teamId, assignedAgentId: userId },
        { assignedAgentId: null },
        actorId,
      );
    }
  }

  async agentSpecialties(userId: number, actor: { role: UserRole }) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    if (!user) throw new NotFoundException('User not found');
    if (!manageableRoles(actor.role).includes(user.role))
      throw new ForbiddenException('No specialty authority for this account');
    const links = await this.prisma.userSpecialty.findMany({
      where: { userId },
      select: {
        specialty: { select: { id: true, name: true, archivedAt: true } },
      },
      orderBy: { specialtyId: 'asc' },
    });
    return links.map((link) => link.specialty);
  }

  async specialtyLink(
    kind: 'agents' | 'teams',
    id: number,
    specialtyId: number,
    add: boolean,
    actor: { id: number; role: UserRole; sessionVersion?: number },
  ) {
    try {
      return await serializable(this.prisma, async (db) => {
        await requireActiveActor(db, actor);
        let label: string;
        if (kind === 'agents') {
          const user = await lockChangeableUser(db, id);
          if (!user) throw new NotFoundException('User not found');
          label = user.displayName;
          if (!manageableRoles(actor.role).includes(user.role))
            throw new ForbiddenException(
              'No specialty authority for this account',
            );
          if (add && user.role !== 'AGENT')
            throw new BadRequestException('Only agents can have specialties');
          if (add && (user.status !== 'ACTIVE' || !user.activatedAt))
            throw new ConflictException('Agent must be active and activated');
        } else {
          await db.$queryRaw`SELECT id FROM "Team" WHERE id = ${id} FOR UPDATE`;
          const team = await db.team.findUnique({ where: { id } });
          if (!team) throw new NotFoundException('Team not found');
          if (add && team.archivedAt)
            throw new ConflictException('Team is archived');
          label = team.name;
        }
        await db.$queryRaw`SELECT id FROM "Specialty" WHERE id = ${specialtyId} FOR SHARE`;
        const specialty = await db.specialty.findUnique({
          where: { id: specialtyId },
        });
        if (!specialty) throw new NotFoundException('Specialty not found');
        if (add && specialty.archivedAt)
          throw new ConflictException('Specialty is archived');
        if (add) {
          if (kind === 'agents')
            await db.userSpecialty.create({
              data: { userId: id, specialtyId },
            });
          else
            await db.teamSpecialty.create({
              data: { teamId: id, specialtyId },
            });
        } else {
          const result =
            kind === 'agents'
              ? await db.userSpecialty.deleteMany({
                  where: { userId: id, specialtyId },
                })
              : await db.teamSpecialty.deleteMany({
                  where: { teamId: id, specialtyId },
                });
          if (!result.count)
            throw new NotFoundException('Specialty relationship not found');
        }
        await recordAudit(db, {
          action: add ? 'specialty.linked' : 'specialty.unlinked',
          entityType: kind === 'agents' ? 'User' : 'Team',
          entityId: id,
          entityLabel: label,
          details: { specialty: specialty.name, specialtyId },
        });
        return { message: add ? 'Specialty linked' : 'Specialty link removed' };
      });
    } catch (error) {
      this.throwConflict(error, 'Specialty is already linked');
      throw error;
    }
  }

  async assignManager(
    teamId: number,
    managerId: number,
    actor: { id: number; role: UserRole; sessionVersion?: number },
  ) {
    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, actor);
      const manager = await this.requireActiveUser(
        db,
        managerId,
        UserRole.MANAGER,
      );
      const team = await this.requireActiveTeam(db, teamId);
      try {
        const link = await db.teamManager.create({
          data: { teamId, managerId },
        });
        await recordAudit(db, {
          action: 'team.manager_assigned',
          entityType: 'Team',
          entityId: teamId,
          entityLabel: team.name,
          details: { manager: manager.displayName, managerId },
        });
        return link;
      } catch (error) {
        this.throwConflict(error, 'This manager already manages this team');
        throw error;
      }
    });
  }

  async removeManager(
    teamId: number,
    managerId: number,
    actor: { id: number; role: UserRole; sessionVersion?: number },
  ) {
    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, actor);
      await db.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR UPDATE`;
      const team = await db.team.findUnique({ where: { id: teamId } });
      if (!team) throw new NotFoundException('Team not found');
      const link = await db.teamManager.findUnique({
        where: { teamId_managerId: { teamId, managerId } },
        include: { manager: { select: { displayName: true } } },
      });
      if (!link)
        throw new ConflictException("This person doesn't manage this team");
      await this.releaseWork(db, teamId, managerId, actor.id);
      await db.teamManager.delete({
        where: { teamId_managerId: { teamId, managerId } },
      });
      await handBackArticles(db, managerId, teamId);
      await recordAudit(db, {
        action: 'team.manager_removed',
        entityType: 'Team',
        entityId: teamId,
        entityLabel: team.name,
        details: { manager: link.manager.displayName, managerId },
      });
      return { message: 'Team manager removed' };
    });
  }

  private async requireActiveUser(
    db: Prisma.TransactionClient,
    id: number,
    role: UserRole,
  ) {
    const user = await lockChangeableUser(db, id);
    if (!user) throw new NotFoundException('User not found');
    if (user.status !== 'ACTIVE' || !user.activatedAt || user.role !== role)
      throw new BadRequestException(
        `Choose an active ${role.toLowerCase().replaceAll('_', ' ')} whose account is activated`,
      );
    return user;
  }

  private async createNamedEntity(
    model: 'region' | 'department' | 'specialty',
    name: string,
  ) {
    try {
      const data = { name };
      return await this.prisma.$transaction(async (db) => {
        await this.assertNameFree(db, model, name, null);
        const record =
          model === 'region'
            ? await db.region.create({ data })
            : model === 'department'
              ? await db.department.create({ data })
              : await db.specialty.create({ data });
        await recordAudit(db, {
          action: `${model}.created`,
          entityType: AUDIT_TYPES[model],
          entityId: record.id,
          entityLabel: record.name,
          after: { name: record.name },
        });
        return record;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(await this.duplicateMessage(model, name));
      throw error;
    }
  }

  private async requireRegion(id: number, db: Prisma.TransactionClient) {
    await db.$queryRaw`SELECT id FROM "Region" WHERE id = ${id} FOR UPDATE`;
    const region = await db.region.findUnique({ where: { id } });
    if (!region) throw new NotFoundException('Region not found');
    if (region.archivedAt) throw new ConflictException('Region is archived');
    return region;
  }

  private async requireTeam(id: number) {
    const team = await this.prisma.team.findUnique({ where: { id } });
    if (!team) throw new NotFoundException('Team not found');
    return team;
  }

  private async requireActiveTeam(db: Prisma.TransactionClient, id: number) {
    await db.$queryRaw`SELECT id FROM "Team" WHERE id = ${id} FOR SHARE`;
    const team = await db.team.findUnique({ where: { id } });
    if (!team) throw new NotFoundException('Team not found');
    if (team.archivedAt) throw new ConflictException('Team is archived');
    return team;
  }

  async maintain(
    model: 'region' | 'department' | 'specialty' | 'team',
    id: number,
    change: { name: string } | { archived: boolean },
    actor: { id: number; role: UserRole; sessionVersion?: number },
  ) {
    if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN')
      throw new ForbiddenException('Organization administration required');
    try {
      return await serializable(this.prisma, async (db) => {
        await requireActiveActor(db, actor);
        const table = {
          region: 'Region',
          department: 'Department',
          specialty: 'Specialty',
          team: 'Team',
        }[model];
        await db.$queryRaw(
          Prisma.sql`SELECT id FROM ${Prisma.raw('"' + table + '"')} WHERE id = ${id} FOR UPDATE`,
        );
        const record = await (model === 'team'
          ? db.team.findUnique({ where: { id } })
          : model === 'region'
            ? db.region.findUnique({ where: { id } })
            : model === 'department'
              ? db.department.findUnique({ where: { id } })
              : db.specialty.findUnique({ where: { id } }));
        if (!record) throw new NotFoundException(`${table} not found`);
        const data: { name?: string; archivedAt?: Date | null } = {};
        if ('name' in change) {
          await this.assertNameFree(db, model, change.name, id);
          data.name = change.name;
        } else {
          if (Boolean(record.archivedAt) === change.archived)
            return {
              id: record.id,
              name: record.name,
              archivedAt: record.archivedAt,
            };
          if (
            model === 'region' &&
            change.archived &&
            (await db.team.findFirst({
              where: { regionId: id, scope: 'REGION', archivedAt: null },
              select: { id: true },
            }))
          )
            throw new ConflictException(
              "Archive the region's active teams first.",
            );
          if (model === 'team') {
            if (change.archived) await this.offboardTeam(db, id, actor.id);
            else {
              const team = await db.team.findUniqueOrThrow({ where: { id } });
              if (team.regionId !== null)
                await this.requireRegion(team.regionId, db);
            }
          }
          data.archivedAt = change.archived ? new Date() : null;
        }
        const select = { id: true, name: true, archivedAt: true } as const;
        const updated =
          model === 'team'
            ? await db.team.update({ where: { id }, data, select })
            : model === 'region'
              ? await db.region.update({ where: { id }, data, select })
              : model === 'department'
                ? await db.department.update({ where: { id }, data, select })
                : await db.specialty.update({ where: { id }, data, select });
        await recordAudit(db, {
          action:
            'name' in change
              ? `${model}.renamed`
              : change.archived
                ? `${model}.archived`
                : `${model}.reactivated`,
          entityType: AUDIT_TYPES[model],
          entityId: id,
          entityLabel: updated.name,
          before:
            'name' in change
              ? { name: record.name }
              : { archived: Boolean(record.archivedAt) },
          after:
            'name' in change
              ? { name: updated.name }
              : { archived: Boolean(updated.archivedAt) },
        });
        return updated;
      });
    } catch (error) {
      this.throwConflict(error, `A ${model} with this name already exists`);
      throw error;
    }
  }

  private async releaseSubtasks(
    db: Prisma.TransactionClient,
    ticketId: number,
    held: { assignedTeamId: number; assignedAgentId?: number },
    data: { assignedTeamId?: null; assignedAgentId: null },
    actorId: number,
  ) {
    const subtasks = await db.subtask.findMany({
      where: {
        ...held,
        ticketId,
        createdInCycle: { outcome: null },
        status: { in: ['TODO', 'IN_PROGRESS'] },
      },
      select: { id: true, assignedAgentId: true },
      orderBy: { id: 'asc' },
    });
    if (!subtasks.length) return;
    await db.subtask.updateMany({
      where: { id: { in: subtasks.map(({ id }) => id) } },
      data,
    });
    for (const subtask of subtasks)
      await notify(db, [subtask.assignedAgentId], {
        type: 'SUBTASK_UNASSIGNED',
        actorUserId: actorId,
        ticketId,
        subtaskId: subtask.id,
      });
  }

  private async offboardTeam(
    db: Prisma.TransactionClient,
    teamId: number,
    actorId: number,
  ) {
    const tickets = await db.ticket.findMany({
      where: {
        status: { in: [...operationalStatuses] },
        OR: [
          { assignedTeamId: teamId },
          {
            subtasks: {
              some: {
                assignedTeamId: teamId,
                status: { in: ['TODO', 'IN_PROGRESS'] },
                createdInCycle: { outcome: null },
              },
            },
          },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const { id } of tickets) {
      await db.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${id} FOR UPDATE`;
      const ticket = await db.ticket.findUniqueOrThrow({
        where: { id },
      });
      if (!(operationalStatuses as readonly string[]).includes(ticket.status))
        continue;
      if (ticket.assignedTeamId === teamId) {
        await db.ticket.update({
          where: { id },
          data: { assignedTeamId: null, ...backToNew(ticket, new Date()) },
        });
        await notify(db, [ticket.assignedAgentId], {
          type: 'PRIMARY_AGENT_UNASSIGNED',
          actorUserId: actorId,
          ticketId: id,
        });
      }
      await this.releaseSubtasks(
        db,
        id,
        { assignedTeamId: teamId },
        { assignedTeamId: null, assignedAgentId: null },
        actorId,
      );
    }
    await db.teamManager.deleteMany({ where: { teamId } });
  }

  private async assertNameFree(
    db: Prisma.TransactionClient,
    model: 'region' | 'department' | 'specialty' | 'team',
    name: string,
    exceptId: number | null,
  ) {
    const select = { id: true, name: true, archivedAt: true } as const;
    const rows =
      model === 'team'
        ? await db.team.findMany({ select })
        : model === 'region'
          ? await db.region.findMany({ select })
          : model === 'department'
            ? await db.department.findMany({ select })
            : await db.specialty.findMany({ select });
    const clash = findNameClash(rows, name, { exceptId });
    if (!clash) return;
    if (model === 'team')
      throw new ConflictException(
        'A team with this name already exists. Team names must be unique across all regions.',
      );
    throw new ConflictException(
      clash.archivedAt
        ? `An archived ${model} already has this name. Reactivate it instead of creating a new one.`
        : `A ${model} with this name already exists`,
    );
  }

  /** An archived record keeps its name: say so, so it can be reactivated. */
  private async duplicateMessage(
    model: 'region' | 'department' | 'specialty',
    name: string,
  ) {
    const where = {
      name: { equals: name.trim(), mode: 'insensitive' as const },
      archivedAt: { not: null },
    };
    const archived =
      model === 'region'
        ? await this.prisma.region.findFirst({ where, select: { id: true } })
        : model === 'department'
          ? await this.prisma.department.findFirst({
              where,
              select: { id: true },
            })
          : await this.prisma.specialty.findFirst({
              where,
              select: { id: true },
            });
    return archived
      ? `An archived ${model} already has this name. Reactivate it instead of creating a new one.`
      : `A ${model} with this name already exists`;
  }

  private throwConflict(error: unknown, message: string): void {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException(message);
    }
  }
}
