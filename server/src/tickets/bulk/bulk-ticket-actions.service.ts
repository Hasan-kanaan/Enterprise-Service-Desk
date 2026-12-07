import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TicketAuthorizationService } from '../ticket-authorization.service';
import { TicketsService } from '../tickets.service';
import type { TicketAuthorizationUser } from '../ticket-authorization.types';
import type { BulkTicketActionDto } from './bulk-ticket-action.dto';

export type BulkResult = {
  id: number;
  ok: boolean;
  /** Why the ticket was skipped, in the words the single-ticket action uses. */
  message?: string;
};

/**
 * Applies one change to several tickets. Each ticket goes through exactly the
 * same method, permission checks, version check and notifications as the
 * single-ticket action, in its own transaction: one refused ticket never
 * undoes or blocks the others, and the caller gets a result per ticket.
 */
@Injectable()
export class BulkTicketActionsService {
  private readonly logger = new Logger(BulkTicketActionsService.name);

  constructor(
    private readonly tickets: TicketsService,
    private readonly prisma: PrismaService,
    private readonly authorization: TicketAuthorizationService,
  ) {}

  /**
   * Teams a bulk reassignment can target: a manager's assignable teams (and
   * they may move tickets between them), or the teams an agent leads. Each
   * ticket is still checked on its own when the change is applied.
   */
  async teams(user: TicketAuthorizationUser) {
    const manager = user.role === UserRole.MANAGER;
    const teams = await this.prisma.team.findMany({
      where: manager
        ? this.authorization.responsibleManagerTeamWhere(user.id)
        : { teamLeadId: user.id, archivedAt: null },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return { canChangeTeam: manager, teams };
  }

  /** Active agents of one of those teams, by name. */
  async people(user: TicketAuthorizationUser, teamId: number, search = '') {
    const { teams } = await this.teams(user);
    if (!teams.some((team) => team.id === teamId))
      throw new NotFoundException('Team not found');
    if (!search.trim()) return [];
    return this.prisma.user.findMany({
      where: {
        role: UserRole.AGENT,
        status: 'ACTIVE',
        activatedAt: { not: null },
        teamMemberships: { some: { teamId } },
        displayName: { contains: search.trim(), mode: 'insensitive' },
      },
      select: { id: true, displayName: true },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: 20,
    });
  }

  async apply(user: TicketAuthorizationUser, dto: BulkTicketActionDto) {
    const ids = dto.tickets.map((ticket) => ticket.id);
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('Each ticket can be listed only once.');
    if (dto.action === 'reassign' && dto.agentId === undefined)
      throw new BadRequestException(
        'Choose an agent, or no agent to leave the tickets with the team.',
      );
    const results: BulkResult[] = [];
    for (const ref of dto.tickets) {
      try {
        await this.applyOne(user, dto, ref.id, ref.expectedUpdatedAt);
        results.push({ id: ref.id, ok: true });
      } catch (error) {
        if (error instanceof HttpException) {
          const message = this.messageOf(error);
          results.push({ id: ref.id, ok: false, message });
        } else {
          this.logger.error(
            `Bulk ${dto.action} failed on ticket ${ref.id}`,
            error instanceof Error ? error.stack : String(error),
          );
          results.push({
            id: ref.id,
            ok: false,
            message:
              'Something went wrong with this ticket. Try it on its own.',
          });
        }
      }
    }
    return {
      results,
      succeeded: results.filter((result) => result.ok).length,
      failed: results.filter((result) => !result.ok).length,
    };
  }

  private messageOf(error: HttpException) {
    const body = error.getResponse();
    if (typeof body === 'string') return body;
    const message = (body as { message?: unknown }).message;
    if (Array.isArray(message)) return message.join(' ');
    return typeof message === 'string' ? message : error.message;
  }

  private applyOne(
    user: TicketAuthorizationUser,
    dto: BulkTicketActionDto,
    ticketId: number,
    expectedUpdatedAt?: string,
  ) {
    switch (dto.action) {
      case 'status':
        return this.tickets.updateStatus(
          ticketId,
          user,
          dto.status!,
          dto.resolutionSummary,
          expectedUpdatedAt,
        );
      case 'priority':
        return this.tickets.update(ticketId, user, {
          priority: dto.priority!,
          expectedUpdatedAt,
        });
      case 'reassign':
        return this.tickets.assign(ticketId, user, {
          ...(dto.teamId !== undefined ? { teamId: dto.teamId } : {}),
          agentId: dto.agentId ?? null,
          expectedUpdatedAt,
        });
    }
  }
}
