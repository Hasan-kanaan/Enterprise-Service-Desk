import { mfaRequiredFor, mfaRoleSettings } from '../auth/mfa/mfa-requirement';
import { manageableRoles } from './account-authority';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  Injectable,
} from '@nestjs/common';
import {
  Prisma,
  UserRole as PrismaUserRole,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FORMER_USER_EMAIL } from '../privacy/anonymize';
import { UserRole } from './user-role.enum';
import { UserStatus } from '../../generated/prisma/client';
import { after, listPage, listWindow } from '../common/list-query';
import { ListUsersDto } from './dto/list-users.dto';
import { UpdateUserMetadataDto } from './dto/update-user-metadata.dto';
import * as bcrypt from 'bcryptjs';
import { assertPassword } from '../auth/password';
import { recordAudit } from '../audit/audit';
import { peopleReportingTo } from './line-managers.service';

/** Audit rows show only the end of a phone number. */
const maskedPhone = (phone: string | null | undefined) =>
  phone ? `•••${phone.slice(-3)}` : null;
type AccountSnapshot = {
  displayName: string;
  jobTitle: string | null;
  phoneNumber: string | null;
  region: { name: string } | null;
  department: { name: string } | null;
};
const accountSnapshot = (user: AccountSnapshot) => ({
  displayName: user.displayName,
  jobTitle: user.jobTitle,
  phone: maskedPhone(user.phoneNumber),
  region: user.region?.name ?? null,
  department: user.department?.name ?? null,
});
/** Active people with at least one deactivated line manager. */
const lineManagerInactiveWhere: Prisma.UserWhereInput = {
  status: 'ACTIVE',
  lineManagers: { some: { manager: { status: 'INACTIVE' } } },
};
/** Active people with no line manager at all (approvals fall back or skip). */
const noLineManagerWhere: Prisma.UserWhereInput = {
  status: 'ACTIVE',
  lineManagers: { none: {} },
};
const names = {
  region: { select: { name: true } },
  department: { select: { name: true } },
} as const;
import {
  lockUser,
  operationalStatuses,
  requireActiveActor,
  serializable,
} from '../prisma/transactions';

export type RefreshTokenRecord = {
  id: number;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  user: UserRecord;
};

function parseEnumFilters<T extends string>(
  value: string,
  allowed: readonly T[],
): T[] {
  const values = [...new Set(value.split(',').filter(Boolean))];
  if (values.some((item) => !allowed.includes(item as T)))
    throw new BadRequestException('Invalid list filter');
  return values as T[];
}

export type UserRecord = {
  id: number;
  displayName: string;
  jobTitle?: string | null;
  email: string;
  password: string | null;
  activatedAt: Date | null;
  role: UserRole;
  status: UserStatus;
  sessionVersion: number;
};

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async updateMetadata(
    actor: {
      id: number;
      role: PrismaUserRole;
      sessionVersion: number;
      sid: string;
    },
    targetId: number,
    change: UpdateUserMetadataDto,
  ) {
    if (
      ![
        'displayName',
        'jobTitle',
        'phoneNumber',
        'regionId',
        'departmentId',
      ].some((key) => change[key as keyof UpdateUserMetadataDto] !== undefined)
    )
      throw new BadRequestException(
        'Provide at least one account metadata field',
      );
    try {
      return await serializable(this.prisma, async (db) => {
        for (const id of [...new Set([actor.id, targetId])].sort(
          (a, b) => a - b,
        ))
          await lockUser(db, id);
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
        const target = await db.user.findUnique({
          where: { id: targetId },
          include: names,
        });
        if (!target) throw new NotFoundException('User not found');
        const allowed = manageableRoles(actor.role);
        if (!allowed.includes(target.role))
          throw new ForbiddenException(
            'No metadata authority for this account',
          );
        if (change.regionId != null && change.regionId !== target.regionId) {
          await db.$queryRaw`SELECT id FROM "Region" WHERE id = ${change.regionId} FOR UPDATE`;
          const region = await db.region.findUnique({
            where: { id: change.regionId },
          });
          if (!region) throw new NotFoundException('Region not found');
          if (region.archivedAt)
            throw new ConflictException('Region is archived');
        }
        if (
          change.departmentId != null &&
          change.departmentId !== target.departmentId
        ) {
          await db.$queryRaw`SELECT id FROM "Department" WHERE id = ${change.departmentId} FOR UPDATE`;
          const department = await db.department.findUnique({
            where: { id: change.departmentId },
          });
          if (!department) throw new NotFoundException('Department not found');
          if (department.archivedAt)
            throw new ConflictException('Department is archived');
        }
        const data: Prisma.UserUncheckedUpdateInput = {};
        if (change.displayName !== undefined)
          data.displayName = change.displayName;
        if (change.jobTitle !== undefined) data.jobTitle = change.jobTitle;
        if (
          change.phoneNumber !== undefined &&
          change.phoneNumber !== target.phoneNumber
        ) {
          data.phoneNumber = change.phoneNumber;
          data.phoneVerifiedAt = null;
        } else if (
          change.phoneNumber === null &&
          target.phoneVerifiedAt !== null
        )
          data.phoneVerifiedAt = null;
        if (
          change.regionId !== undefined &&
          change.regionId !== target.regionId
        )
          data.regionId = change.regionId;
        if (
          change.departmentId !== undefined &&
          change.departmentId !== target.departmentId
        )
          data.departmentId = change.departmentId;
        const select = {
          id: true,
          displayName: true,
          jobTitle: true,
          email: true,
          role: true,
          status: true,
          activatedAt: true,
          phoneNumber: true,
          region: { select: { id: true, name: true, archivedAt: true } },
          department: { select: { id: true, name: true, archivedAt: true } },
        } satisfies Prisma.UserSelect;
        if (!Object.keys(data).length)
          return db.user.findUniqueOrThrow({ where: { id: targetId }, select });
        const updated = await db.user.update({
          where: { id: targetId },
          data,
          select,
        });
        await recordAudit(db, {
          action: 'account.updated',
          entityType: 'User',
          entityId: targetId,
          entityLabel: updated.displayName,
          before: accountSnapshot(target),
          after: accountSnapshot(updated),
        });
        return updated;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException('Account metadata conflict');
      throw error;
    }
  }

  async updateOwnMetadata(
    actor: {
      id: number;
      role: PrismaUserRole;
      sessionVersion: number;
      sid: string;
    },
    change: UpdateUserMetadataDto,
  ) {
    if (
      change.departmentId !== undefined ||
      !['displayName', 'jobTitle', 'phoneNumber', 'regionId'].some(
        (key) => change[key as keyof UpdateUserMetadataDto] !== undefined,
      )
    )
      throw new BadRequestException('Provide valid profile fields');

    await serializable(this.prisma, async (db) => {
      await lockUser(db, actor.id);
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

      if (
        change.regionId != null &&
        change.regionId !==
          (
            await db.user.findUniqueOrThrow({
              where: { id: actor.id },
              select: { regionId: true },
            })
          ).regionId
      ) {
        await db.$queryRaw`SELECT id FROM "Region" WHERE id = ${change.regionId} FOR UPDATE`;
        const region = await db.region.findUnique({
          where: { id: change.regionId },
        });
        if (!region) throw new NotFoundException('Region not found');
        if (region.archivedAt)
          throw new ConflictException('Region is archived');
      }

      const data: Prisma.UserUncheckedUpdateInput = {};
      if (change.displayName !== undefined)
        data.displayName = change.displayName;
      if (change.jobTitle !== undefined) data.jobTitle = change.jobTitle;
      if (change.phoneNumber !== undefined) {
        data.phoneNumber = change.phoneNumber;
        data.phoneVerifiedAt = null;
      }
      if (change.regionId !== undefined) data.regionId = change.regionId;
      if (Object.keys(data).length) {
        const before = await db.user.findUniqueOrThrow({
          where: { id: actor.id },
          include: names,
        });
        const after = await db.user.update({
          where: { id: actor.id },
          data,
          include: names,
        });
        await recordAudit(db, {
          action: 'profile.updated',
          entityType: 'User',
          entityId: actor.id,
          entityLabel: after.displayName,
          before: accountSnapshot(before),
          after: accountSnapshot(after),
        });
      }
    });
    return { message: 'Profile updated' };
  }

  async changePassword(
    actor: { id: number; role: PrismaUserRole; sessionVersion: number },
    targetId: number,
    newPassword: string,
    currentPassword?: string,
  ) {
    assertPassword(newPassword);
    if (currentPassword !== undefined) assertPassword(currentPassword, 1);
    const password = await bcrypt.hash(newPassword, 10);
    return serializable(this.prisma, async (db) => {
      for (const id of [...new Set([actor.id, targetId])].sort((a, b) => a - b))
        await lockUser(db, id);
      await requireActiveActor(db, actor);
      const target = await db.user.findUnique({ where: { id: targetId } });
      if (!target) throw new NotFoundException('User not found');
      if (currentPassword !== undefined) {
        if (
          actor.id !== targetId ||
          !target.password ||
          !(await bcrypt.compare(currentPassword, target.password))
        )
          throw new BadRequestException('Current password is incorrect');
        if (await bcrypt.compare(newPassword, target.password))
          throw new BadRequestException('Choose a different new password');
      } else {
        throw new ForbiddenException('Use a password reset email');
      }
      await db.user.update({
        where: { id: targetId },
        data: {
          password,
          passwordChangeRequired: false,
          sessionVersion: { increment: 1 },
        },
      });
      await db.userSession.updateMany({
        where: { userId: targetId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await db.refreshToken.updateMany({
        where: { userId: targetId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await db.accountActionToken.updateMany({
        where: { userId: targetId, usedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await recordAudit(db, {
        action: 'password.changed',
        entityType: 'User',
        entityId: targetId,
        entityLabel: target.displayName,
        details: { allSessionsSignedOut: true },
      });
      return { message: 'Password updated. Sign in again.' };
    });
  }

  private async reconcileResponsibilities(
    db: Prisma.TransactionClient,
    targetId: number,
    leavingAgent = false,
  ) {
    const tickets = await db.ticket.findMany({
      where: {
        status: { in: [...operationalStatuses] },
        OR: [
          { assignedManagerId: targetId },
          { assignedAgentId: targetId },
          {
            subtasks: {
              some: {
                assignedAgentId: targetId,
                ...(leavingAgent
                  ? {}
                  : {
                      status: {
                        in: ['TODO', 'IN_PROGRESS'] as (
                          'TODO' | 'IN_PROGRESS'
                        )[],
                      },
                    }),
                createdInCycle: { outcome: null },
              },
            },
          },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const ticket of tickets) {
      await db.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${ticket.id} FOR UPDATE`;
      const current = await db.ticket.findUniqueOrThrow({
        where: { id: ticket.id },
        include: {
          workCycles: { orderBy: { sequenceNumber: 'desc' }, take: 1 },
        },
      });
      if (!(operationalStatuses as readonly string[]).includes(current.status))
        continue;
      if (current.assignedManagerId === targetId) {
        await db.ticket.update({
          where: { id: current.id },
          data: {
            status: 'NEW',
            assignedManagerId: null,
            assignedTeamId: null,
            assignedAgentId: null,
          },
        });
      } else if (current.assignedAgentId === targetId) {
        await db.ticket.update({
          where: { id: current.id },
          data: { assignedAgentId: null },
        });
      }
      const cycle = current.workCycles[0];
      if (cycle && cycle.outcome === null)
        await db.subtask.updateMany({
          where: {
            ticketId: current.id,
            createdInCycleId: cycle.id,
            assignedAgentId: targetId,
            ...(leavingAgent
              ? {}
              : {
                  status: {
                    in: ['TODO', 'IN_PROGRESS'] as ('TODO' | 'IN_PROGRESS')[],
                  },
                }),
          },
          data: { assignedAgentId: null },
        });
    }
    await db.team.updateMany({
      where: { teamLeadId: targetId },
      data: { teamLeadId: null },
    });
    const managerlessTeams = await db.team.findMany({
      where: {
        scope: 'REGION',
        archivedAt: null,
        managers: { some: { managerId: targetId } },
      },
      select: { id: true, name: true },
      orderBy: { id: 'asc' },
    });
    await db.teamManager.deleteMany({ where: { managerId: targetId } });
    if (leavingAgent)
      await db.teamMember.deleteMany({ where: { userId: targetId } });
    return managerlessTeams;
  }

  private async revokeAuthorization(
    db: Prisma.TransactionClient,
    targetId: number,
  ) {
    const revokedAt = new Date();
    await db.userSession.updateMany({
      where: { userId: targetId, revokedAt: null },
      data: { revokedAt },
    });
    await db.refreshToken.updateMany({
      where: { userId: targetId, revokedAt: null },
      data: { revokedAt },
    });
    await db.accountActionToken.updateMany({
      where: { userId: targetId, usedAt: null, revokedAt: null },
      data: { revokedAt },
    });
  }

  private async requireSession(
    db: Prisma.TransactionClient,
    actor: { id: number; sid?: string },
  ) {
    if (!actor.sid) return;
    await db.$queryRaw`SELECT id FROM "UserSession" WHERE id = ${actor.sid} FOR SHARE`;
    if (
      !(await db.userSession.findFirst({
        where: { id: actor.sid, userId: actor.id, revokedAt: null },
        select: { id: true },
      }))
    )
      throw new UnauthorizedException('Account or session is no longer active');
  }

  async updateRole(
    actor: {
      id: number;
      role: PrismaUserRole;
      sessionVersion: number;
      sid: string;
    },
    targetId: number,
    role: PrismaUserRole,
  ) {
    return serializable(this.prisma, async (db) => {
      for (const id of [...new Set([actor.id, targetId])].sort((a, b) => a - b))
        await lockUser(db, id);
      await requireActiveActor(db, actor);
      await this.requireSession(db, actor);
      const target = await db.user.findUnique({ where: { id: targetId } });
      if (!target) throw new NotFoundException('User not found');
      const allowed = manageableRoles(actor.role);
      if (!allowed.includes(target.role) || !allowed.includes(role))
        throw new ForbiddenException(
          'No role-transition authority for this account or destination',
        );
      if (target.role === role)
        return { id: target.id, role, managerlessTeams: [], changed: false };
      const managerlessTeams = await this.reconcileResponsibilities(
        db,
        targetId,
        target.role === 'AGENT',
      );
      await db.user.update({
        where: { id: targetId },
        data: { role, sessionVersion: { increment: 1 } },
      });
      await this.revokeAuthorization(db, targetId);
      await recordAudit(db, {
        action: 'account.role_changed',
        entityType: 'User',
        entityId: targetId,
        entityLabel: target.displayName,
        before: { role: target.role },
        after: { role },
        details: {
          allSessionsSignedOut: true,
          ...(managerlessTeams.length
            ? { teamsLeftWithoutManager: managerlessTeams.map((t) => t.name) }
            : {}),
        },
      });
      return { id: targetId, role, managerlessTeams, changed: true };
    });
  }

  async updateStatus(
    actor: {
      id: number;
      role: PrismaUserRole;
      sessionVersion?: number;
      sid?: string;
    },
    targetId: number,
    status: UserStatus,
  ) {
    return serializable(this.prisma, async (db) => {
      for (const id of [...new Set([actor.id, targetId])].sort((a, b) => a - b))
        await lockUser(db, id);
      await requireActiveActor(db, actor);
      await this.requireSession(db, actor);
      const target = await db.user.findUnique({ where: { id: targetId } });
      if (!target) throw new NotFoundException('User not found');
      const allowed = manageableRoles(actor.role);
      if (!allowed.includes(target.role))
        throw new ForbiddenException('No lifecycle authority for this account');
      if (target.erasedAt)
        throw new ConflictException(
          'This account was erased and stays inactive',
        );
      if (target.status === status)
        return {
          id: target.id,
          status: target.status,
          managerlessTeams: [],
          peopleWithInactiveLineManager: { count: 0, people: [] },
        };
      const managerlessTeams =
        status === 'INACTIVE'
          ? await this.reconcileResponsibilities(db, targetId)
          : [];
      if (status === 'INACTIVE') await this.revokeAuthorization(db, targetId);
      const updated = await db.user.update({
        where: { id: targetId },
        data: {
          status,
          ...(status === 'INACTIVE'
            ? { sessionVersion: { increment: 1 }, deactivatedAt: new Date() }
            : { deactivatedAt: null }),
        },
        select: { id: true, status: true },
      });
      await recordAudit(db, {
        action:
          status === 'INACTIVE' ? 'account.deactivated' : 'account.reactivated',
        entityType: 'User',
        entityId: targetId,
        entityLabel: target.displayName,
        before: { status: target.status },
        after: { status },
        details: {
          ...(status === 'INACTIVE' ? { allSessionsSignedOut: true } : {}),
          ...(managerlessTeams.length
            ? { teamsLeftWithoutManager: managerlessTeams.map((t) => t.name) }
            : {}),
        },
      });
      // Their reports keep the link; an administrator decides what changes.
      const peopleWithInactiveLineManager =
        status === 'INACTIVE'
          ? await peopleReportingTo(db, targetId)
          : { count: 0, people: [] };
      return { ...updated, managerlessTeams, peopleWithInactiveLineManager };
    });
  }

  async issueSession(
    userId: number,
    expectedVersion: number,
    tokenHash: string,
    expiresAt: Date,
    consumedHash?: string,
    deviceLabel?: string,
    mfa: { setupRequired?: boolean; verifiedAt?: Date } = {},
  ) {
    return serializable(this.prisma, async (db) => {
      const user = await lockUser(db, userId);
      if (
        !user ||
        user.status !== 'ACTIVE' ||
        !user.activatedAt ||
        !user.password ||
        user.sessionVersion !== expectedVersion
      )
        throw new UnauthorizedException(
          'Account or session is no longer active',
        );
      let sid: string;
      let mfaSetupRequired = false;
      if (consumedHash) {
        const previous = await db.refreshToken.findUnique({
          where: { tokenHash: consumedHash },
          include: { session: true },
        });
        if (
          !previous?.session ||
          previous.session.userId !== userId ||
          previous.session.revokedAt
        )
          throw new UnauthorizedException('Invalid or expired refresh token');
        sid = previous.session.id;
        mfaSetupRequired = previous.session.mfaSetupRequired;
        await db.userSession.updateMany({
          where: { id: sid, lastUsedAt: { lt: new Date(Date.now() - 60000) } },
          data: { lastUsedAt: new Date() },
        });
        const consumed = await db.refreshToken.updateMany({
          where: {
            tokenHash: consumedHash,
            userId,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { revokedAt: new Date() },
        });
        if (consumed.count !== 1)
          throw new UnauthorizedException('Invalid or expired refresh token');
      } else {
        mfaSetupRequired = !!mfa.setupRequired;
        sid = (
          await db.userSession.create({
            data: {
              userId,
              deviceLabel,
              mfaSetupRequired,
              mfaVerifiedAt: mfa.verifiedAt ?? null,
            },
          })
        ).id;
        await recordAudit(db, {
          action: 'auth.sign_in',
          entityType: 'User',
          entityId: userId,
          entityLabel: user.displayName,
          actor: {
            id: user.id,
            displayName: user.displayName,
            role: user.role,
            sessionId: sid,
          },
          details: deviceLabel ? { device: deviceLabel } : undefined,
        });
      }
      await db.refreshToken.create({
        data: { userId, tokenHash, expiresAt, sessionId: sid },
      });
      return { ...user, sid, mfaSetupRequired };
    });
  }

  /** A sign-in that was refused. Nothing changed, so there is no transaction. */
  async recordFailedSignIn(
    user: { id: number; displayName: string } | null,
    reason: string,
  ) {
    await recordAudit(this.prisma, {
      action: 'auth.sign_in_failed',
      entityType: 'User',
      entityId: user?.id ?? null,
      entityLabel: user?.displayName ?? null,
      actor: null,
      details: { reason },
    });
  }

  async hasActivatedSuperAdmin(): Promise<boolean> {
    const user = await this.prisma.user.findFirst({
      where: { role: PrismaUserRole.SUPER_ADMIN, activatedAt: { not: null } },
      select: { id: true },
    });

    return user !== null;
  }

  async findAll(query: ListUsersDto = {}) {
    const { limit, position, search } = listWindow(query, false);
    const roleMfa = await mfaRoleSettings(this.prisma);
    const users = await this.prisma.user.findMany({
      where: {
        AND: [
          after(position),
          // The shared placeholder of anonymized tickets is not an account.
          { NOT: { email: FORMER_USER_EMAIL } },
          ...(query.role
            ? [
                {
                  role: {
                    in: parseEnumFilters(
                      query.role,
                      Object.values(PrismaUserRole),
                    ),
                  },
                },
              ]
            : []),
          ...(query.status
            ? [
                {
                  status: {
                    in: parseEnumFilters(
                      query.status,
                      Object.values(UserStatus),
                    ),
                  },
                },
              ]
            : []),
          search
            ? {
                OR: [
                  { displayName: { contains: search, mode: 'insensitive' } },
                  { email: { contains: search, mode: 'insensitive' } },
                ],
              }
            : {},
          query.lineManagerInactive ? lineManagerInactiveWhere : {},
          query.noLineManager ? noLineManagerWhere : {},
        ],
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
      select: {
        id: true,
        displayName: true,
        jobTitle: true,
        email: true,
        role: true,
        status: true,
        sessionVersion: true,
        activatedAt: true,
        erasedAt: true,
        phoneNumber: true,
        mfaRequired: true,
        mfa: { select: { confirmedAt: true } },
        region: { select: { id: true, name: true, archivedAt: true } },
        department: { select: { id: true, name: true, archivedAt: true } },
        lineManagers: {
          where: { manager: { status: 'INACTIVE' } },
          select: { id: true },
          take: 1,
        },
      },
    });

    return listPage(
      users.map(({ lineManagers, mfa, mfaRequired, ...user }) => ({
        ...user,
        mfaEnabled: !!mfa?.confirmedAt,
        // Effective: role always, role ticked in settings, or this person.
        mfaRequired: mfaRequiredFor({ role: user.role, mfaRequired }, roleMfa),
        mfaRequiredForPerson: mfaRequired,
        lineManagerInactive:
          user.status === 'ACTIVE' && lineManagers.length > 0,
      })),
      limit,
      false,
    );
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email: normalized },
      select: {
        id: true,
        displayName: true,
        jobTitle: true,
        email: true,
        password: true,
        role: true,
        status: true,
        sessionVersion: true,
        activatedAt: true,
      },
    });

    return user ? { ...user, role: user.role as UserRole } : null;
  }

  async create(data: {
    displayName: string;
    jobTitle: string;
    email: string;
    phoneNumber?: string;
    role: UserRole;
  }): Promise<Omit<UserRecord, 'password'>> {
    const normalizedEmail = data.email.trim().toLowerCase();

    if (await this.findByEmail(normalizedEmail)) {
      throw new ConflictException('User with this email already exists');
    }

    try {
      return await this.prisma
        .$transaction(async (db) => {
          const user = await db.user.create({
            data: {
              displayName: data.displayName.trim(),
              jobTitle: data.jobTitle.trim(),
              email: normalizedEmail,
              phoneNumber: data.phoneNumber,
              role: data.role,
            },
            select: {
              id: true,
              displayName: true,
              jobTitle: true,
              email: true,
              role: true,
              status: true,
              sessionVersion: true,
              activatedAt: true,
            },
          });
          await recordAudit(db, {
            action: 'account.created',
            entityType: 'User',
            entityId: user.id,
            entityLabel: user.displayName,
            after: {
              displayName: user.displayName,
              jobTitle: user.jobTitle,
              email: user.email,
              role: user.role,
            },
          });
          return user;
        })
        .then((user) => ({ ...user, role: user.role as UserRole }));
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('User with this email already exists');
      }

      throw error;
    }
  }

  async findRefreshToken(
    tokenHash: string,
  ): Promise<RefreshTokenRecord | null> {
    const token = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    return token
      ? {
          id: token.id,
          tokenHash: token.tokenHash,
          expiresAt: token.expiresAt,
          revokedAt: token.revokedAt,
          user: { ...token.user, role: token.user.role as UserRole },
        }
      : null;
  }

  async revokeRefreshToken(tokenHash: string): Promise<boolean> {
    const token = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
    });
    if (!token?.sessionId) return false;
    await this.revokeSessions(
      token.userId,
      token.sessionId,
      false,
      undefined,
      'auth.sign_out',
    );
    return true;
  }

  async listSessions(userId: number, sid: string) {
    const sessions = await this.prisma.userSession.findMany({
      where: {
        userId,
        revokedAt: null,
        refreshTokens: {
          some: { revokedAt: null, expiresAt: { gt: new Date() } },
        },
      },
      select: {
        id: true,
        createdAt: true,
        lastUsedAt: true,
        deviceLabel: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return sessions.map((session) => ({
      ...session,
      current: session.id === sid,
    }));
  }

  async revokeSessions(
    userId: number,
    sid: string,
    others = false,
    currentSid?: string,
    action: 'session.revoked' | 'auth.sign_out' = 'session.revoked',
  ) {
    return serializable(this.prisma, async (db) => {
      const owner = await lockUser(db, userId);
      if (
        currentSid &&
        !(await db.userSession.findFirst({
          where: { id: currentSid, userId, revokedAt: null },
        }))
      )
        throw new UnauthorizedException();
      const where = { userId, id: others ? { not: sid } : sid };
      if (!others && !(await db.userSession.findFirst({ where })))
        throw new NotFoundException('Session not found');
      const revoked = await db.userSession.updateMany({
        where: { ...where, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await db.refreshToken.updateMany({
        where: { userId, session: where, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (revoked.count && owner)
        await recordAudit(db, {
          action,
          entityType: 'Session',
          entityId: others ? null : sid,
          entityLabel: owner.displayName,
          // Signing out happens without an access token: the owner did it.
          ...(action === 'auth.sign_out'
            ? {
                actor: {
                  id: owner.id,
                  displayName: owner.displayName,
                  role: owner.role,
                  sessionId: sid,
                },
              }
            : {}),
          details: others
            ? { otherSessions: revoked.count, userId }
            : { userId },
        });
      return { message: 'Sessions revoked' };
    });
  }
}
