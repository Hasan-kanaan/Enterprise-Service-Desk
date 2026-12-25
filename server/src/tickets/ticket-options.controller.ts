import { isStaffRole } from './ticket-access';
import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseOptionalIdPipe } from '../common/input/ids';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { UserRole } from '../users/user-role.enum';
import { foundPerson, foundPersonSelect } from '../common/people-lookup';
import { PrismaService } from '../prisma/prisma.service';
import { storedFields } from './category-forms';
import { realPersonWhere } from '../privacy/anonymize';

@Controller('ticket-options')
@UseGuards(AuthGuard, RolesGuard)
@Roles(
  UserRole.EMPLOYEE,
  UserRole.AGENT,
  UserRole.MANAGER,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
)
export class TicketOptionsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Req() request: { user: { sub: number; role: UserRole } }) {
    const select = { id: true, name: true } as const;
    const orderBy = { name: 'asc' } as const;
    const [categories, tags, regions, departments, requesterDefaults] =
      await Promise.all([
        this.prisma.ticketCategory.findMany({
          where: { archivedAt: null },
          select: {
            ...select,
            hint: true,
            approvalRule: true,
            formVersions: {
              orderBy: { version: 'desc' },
              take: 1,
              select: { id: true, fields: true },
            },
          },
          orderBy,
        }),
        isStaffRole(request.user.role)
          ? this.prisma.ticketTag.findMany({
              where: { archivedAt: null },
              select,
              orderBy,
            })
          : ([] as { id: number; name: string }[]),
        this.prisma.region.findMany({
          where: { archivedAt: null },
          select,
          orderBy,
        }),
        this.prisma.department.findMany({
          where: { archivedAt: null },
          select,
          orderBy,
        }),
        this.prisma.user.findUniqueOrThrow({
          where: { id: request.user.sub },
          select: { regionId: true, departmentId: true },
        }),
      ]);
    return {
      categories: categories.map(
        ({ formVersions, approvalRule, ...category }) => {
          const fields = formVersions[0]
            ? storedFields(formVersions[0].fields)
            : [];
          return {
            ...category,
            needsApproval: approvalRule !== null,
            form: fields.length
              ? { versionId: formVersions[0].id, fields }
              : null,
          };
        },
      ),
      tags,
      regions,
      departments,
      requesterDefaults,
    };
  }

  @Get('regions')
  async regions(@Req() request: { user: { sub: number } }) {
    const regions = await this.prisma.region.findMany({
      where: {
        OR: [
          { archivedAt: null },
          { users: { some: { id: request.user.sub } } },
        ],
      },
      select: { id: true, name: true, archivedAt: true },
      orderBy: { name: 'asc' },
    });
    return regions.map(({ id, name, archivedAt }) => ({
      id,
      name,
      archived: archivedAt !== null,
    }));
  }

  /** Teams for the all-tickets filter, archived ones included (old tickets). */
  @Get('teams')
  @Roles(UserRole.AGENT, UserRole.MANAGER, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  teams() {
    return this.prisma.team.findMany({
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 500,
    });
  }

  /**
   * People for the all-tickets filters: agents (managers can have tickets
   * too), or requesters (anyone). Name only, a search is required, and at most 20 come back.
   * With id instead of a search: that one person, to label a chosen filter.
   */
  @Get('people')
  @Roles(UserRole.AGENT, UserRole.MANAGER, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async people(
    @Query('kind') kind?: string,
    @Query('search') search?: string,
    @Query('id', ParseOptionalIdPipe) userId?: number,
  ) {
    const roles = { agent: ['AGENT', 'MANAGER'], requester: null }[
      kind as 'agent' | 'requester'
    ];
    if (roles === undefined)
      throw new BadRequestException('Choose agent or requester');
    const role = roles ? { role: { in: roles as UserRole[] } } : {};
    if (userId !== undefined) {
      const chosen = await this.prisma.user.findMany({
        where: { id: userId, ...role },
        select: foundPersonSelect,
      });
      return chosen.map(foundPerson);
    }
    const text = typeof search === 'string' ? search.trim().slice(0, 120) : '';
    if (text.length < 2) return [];
    const found = await this.prisma.user.findMany({
      where: {
        activatedAt: { not: null },
        displayName: { contains: text, mode: 'insensitive' },
        ...realPersonWhere,
        ...role,
      },
      select: foundPersonSelect,
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: 20,
    });
    return found.map(foundPerson);
  }
}
