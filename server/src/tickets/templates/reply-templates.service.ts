import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TicketAuthorizationService } from '../ticket-authorization.service';
import type { TicketAuthorizationUser } from '../ticket-authorization.types';
import { TicketVisibilityService } from '../ticket-visibility.service';
import {
  PLACEHOLDERS,
  fillPlaceholders,
  firstName,
  unknownPlaceholders,
} from './placeholders';
import type {
  CreateReplyTemplateDto,
  UpdateReplyTemplateDto,
} from './reply-templates.dto';

export const MAX_TEMPLATES_PER_SCOPE = 100;

const select = {
  id: true,
  teamId: true,
  title: true,
  body: true,
  setStatus: true,
  updatedAt: true,
  updatedBy: { select: { id: true, displayName: true } },
} satisfies Prisma.ReplyTemplateSelect;

type TeamAccess = { id: number; name: string; canManage: boolean };

/**
 * Reply templates. Anyone in support keeps personal templates; a team's
 * templates are used by its members, lead and manager, and edited only by the
 * lead and the manager. Using a template on a ticket needs the same support
 * access as replying by hand, and its follow-up status the same status rights.
 */
@Injectable()
export class ReplyTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
    private readonly authorization: TicketAuthorizationService,
  ) {}

  /** Active teams whose templates this person may use, and which they manage. */
  async teams(user: TicketAuthorizationUser): Promise<TeamAccess[]> {
    const teams = await this.prisma.team.findMany({
      where: {
        archivedAt: null,
        OR: [
          { members: { some: { userId: user.id } } },
          ...(user.role === UserRole.AGENT ? [{ teamLeadId: user.id }] : []),
          ...(user.role === UserRole.MANAGER
            ? [{ managers: { some: { managerId: user.id } } }]
            : []),
        ],
      },
      select: {
        id: true,
        name: true,
        teamLeadId: true,
        managers: { select: { managerId: true } },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return teams.map((team) => ({
      id: team.id,
      name: team.name,
      canManage:
        (user.role === UserRole.AGENT && team.teamLeadId === user.id) ||
        (user.role === UserRole.MANAGER &&
          team.managers.some((m) => m.managerId === user.id)),
    }));
  }

  async list(user: TicketAuthorizationUser) {
    const teams = await this.teams(user);
    const rows = await this.prisma.replyTemplate.findMany({
      where: {
        OR: [
          { ownerId: user.id },
          { teamId: { in: teams.map((team) => team.id) } },
        ],
      },
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
      select,
    });
    return {
      placeholders: PLACEHOLDERS,
      personal: rows.filter((row) => row.teamId === null),
      teams: teams.map((team) => ({
        team: { id: team.id, name: team.name },
        canManage: team.canManage,
        templates: rows.filter((row) => row.teamId === team.id),
      })),
    };
  }

  async create(user: TicketAuthorizationUser, dto: CreateReplyTemplateDto) {
    const { title, body } = this.clean(dto.title, dto.body);
    const scope =
      dto.scope === 'team'
        ? { teamId: await this.managedTeam(user, dto.teamId!) }
        : { ownerId: user.id };
    return this.prisma.$transaction(async (db) => {
      // Serialize creations in one scope so the limit holds.
      if (scope.teamId)
        await db.$queryRaw`SELECT id FROM "Team" WHERE id = ${scope.teamId} FOR UPDATE`;
      else
        await db.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      if (
        (await db.replyTemplate.count({ where: scope })) >=
        MAX_TEMPLATES_PER_SCOPE
      )
        throw new ConflictException(
          `There can be at most ${MAX_TEMPLATES_PER_SCOPE} templates here. Delete one first.`,
        );
      return db.replyTemplate.create({
        data: {
          ...scope,
          title,
          body,
          setStatus: dto.setStatus ?? null,
          updatedById: user.id,
        },
        select,
      });
    });
  }

  async update(
    user: TicketAuthorizationUser,
    id: number,
    dto: UpdateReplyTemplateDto,
  ) {
    await this.editable(user, id);
    const title =
      dto.title === undefined ? undefined : this.clean(dto.title, 'x').title;
    const body =
      dto.body === undefined ? undefined : this.clean('x', dto.body).body;
    return this.prisma.replyTemplate.update({
      where: { id },
      data: {
        ...(title !== undefined ? { title } : {}),
        ...(body !== undefined ? { body } : {}),
        ...(dto.setStatus !== undefined ? { setStatus: dto.setStatus } : {}),
        updatedById: user.id,
      },
      select,
    });
  }

  async remove(user: TicketAuthorizationUser, id: number) {
    await this.editable(user, id);
    await this.prisma.replyTemplate.delete({ where: { id } });
    return { id };
  }

  /**
   * The template's text filled in for one ticket, and whether its follow-up
   * status is allowed right now for this person.
   */
  async render(user: TicketAuthorizationUser, ticketId: number, id: number) {
    const template = await this.usable(user, id);
    const ticket = await this.prisma.ticket.findFirst({
      where: { AND: [{ id: ticketId }, this.visibility.supportWhere(user)] },
      select: {
        id: true,
        title: true,
        status: true,
        requesterId: true,
        assignedManagerId: true,
        assignedAgentId: true,
        assignedTeamId: true,
        assignedTeam: { select: { teamLeadId: true } },
        requester: { select: { displayName: true } },
        category: { select: { name: true } },
      },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    const me = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { displayName: true },
    });
    let statusAllowed = false;
    if (template.setStatus)
      try {
        this.authorization.assertCanTransitionStatus(
          user,
          ticket,
          template.setStatus,
        );
        statusAllowed = true;
      } catch {
        statusAllowed = false;
      }
    return {
      body: fillPlaceholders(template.body, {
        'requester.firstName': firstName(ticket.requester.displayName),
        'requester.name': ticket.requester.displayName,
        'ticket.number': `#${ticket.id}`,
        'ticket.title': ticket.title,
        'ticket.category': ticket.category.name,
        'agent.firstName': firstName(me.displayName),
        'agent.name': me.displayName,
      }),
      setStatus: template.setStatus,
      statusAllowed,
    };
  }

  private clean(title: string, body: string) {
    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle || !cleanBody)
      throw new BadRequestException('A template needs a title and some text.');
    const unknown = unknownPlaceholders(cleanBody);
    if (unknown.length)
      throw new BadRequestException(
        `Unknown placeholder${unknown.length > 1 ? 's' : ''}: ${unknown
          .map((name) => `{{${name}}}`)
          .join(
            ', ',
          )}. Available: ${PLACEHOLDERS.map((name) => `{{${name}}}`).join(', ')}.`,
      );
    return { title: cleanTitle, body: cleanBody };
  }

  private async managedTeam(user: TicketAuthorizationUser, teamId: number) {
    const team = (await this.teams(user)).find((item) => item.id === teamId);
    if (!team?.canManage)
      throw new ForbiddenException(
        "Only the team's lead or manager can change its templates.",
      );
    return team.id;
  }

  private async editable(user: TicketAuthorizationUser, id: number) {
    const template = await this.prisma.replyTemplate.findUnique({
      where: { id },
      select: { ownerId: true, teamId: true },
    });
    if (template?.ownerId === user.id) return;
    if (template?.teamId) {
      const team = (await this.teams(user)).find(
        (t) => t.id === template.teamId,
      );
      if (team?.canManage) return;
      if (team)
        throw new ForbiddenException(
          "Only the team's lead or manager can change its templates.",
        );
    }
    throw new NotFoundException('Template not found');
  }

  private async usable(user: TicketAuthorizationUser, id: number) {
    const template = await this.prisma.replyTemplate.findUnique({
      where: { id },
      select: { ownerId: true, teamId: true, body: true, setStatus: true },
    });
    if (
      template &&
      (template.ownerId === user.id ||
        (template.teamId &&
          (await this.teams(user)).some((team) => team.id === template.teamId)))
    )
      return template;
    throw new NotFoundException('Template not found');
  }
}
