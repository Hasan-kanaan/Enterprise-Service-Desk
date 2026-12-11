import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { UserRole } from '../users/user-role.enum';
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
  async list(@Req() request: { user: { sub: number } }) {
    const select = { id: true, name: true } as const;
    const orderBy = { name: 'asc' } as const;
    const [categories, tags, regions, departments, requesterDefaults] =
      await Promise.all([
        this.prisma.ticketCategory.findMany({
          where: { archivedAt: null },
          select: {
            ...select,
            hint: true,
            formVersions: {
              orderBy: { version: 'desc' },
              take: 1,
              select: { id: true, fields: true },
            },
          },
          orderBy,
        }),
        this.prisma.ticketTag.findMany({
          where: { archivedAt: null },
          select,
          orderBy,
        }),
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
      categories: categories.map(({ formVersions, ...category }) => {
        const fields = formVersions[0]
          ? storedFields(formVersions[0].fields)
          : [];
        return {
          ...category,
          form: fields.length
            ? { versionId: formVersions[0].id, fields }
            : null,
        };
      }),
      tags,
      regions,
      departments,
      requesterDefaults,
    };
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
   * People for the all-tickets filters: agents, managers, or requesters
   * (anyone). Name only, a search is required, and at most 20 come back.
   * With id instead of a search: that one person, to label a chosen filter.
   */
  @Get('people')
  @Roles(UserRole.AGENT, UserRole.MANAGER, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  people(
    @Query('kind') kind?: string,
    @Query('search') search?: string,
    @Query('id') id?: string,
  ) {
    const roles = { agent: ['AGENT'], manager: ['MANAGER'], requester: null }[
      kind as 'agent' | 'manager' | 'requester'
    ];
    if (roles === undefined)
      throw new BadRequestException('Choose agent, manager or requester');
    const role = roles ? { role: { in: roles as UserRole[] } } : {};
    if (id !== undefined) {
      const userId = Number(id);
      if (!Number.isInteger(userId) || userId < 1 || userId > 2147483647)
        throw new BadRequestException('Choose a valid person');
      return this.prisma.user.findMany({
        where: { id: userId, ...role },
        select: { id: true, displayName: true },
      });
    }
    const text = typeof search === 'string' ? search.trim().slice(0, 120) : '';
    if (text.length < 2) return [];
    return this.prisma.user.findMany({
      where: {
        activatedAt: { not: null },
        displayName: { contains: text, mode: 'insensitive' },
        ...realPersonWhere,
        ...role,
      },
      select: { id: true, displayName: true },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: 20,
    });
  }
}
