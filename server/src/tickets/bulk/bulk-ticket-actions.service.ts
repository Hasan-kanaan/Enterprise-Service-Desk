import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { realPersonWhere } from '../../privacy/anonymize';
import { foundPerson, foundPersonSelect } from '../../common/people-lookup';
import { PrismaService } from '../../prisma/prisma.service';
import { teamPeopleWhere } from '../ticket-ownership';
import { TicketsService } from '../tickets.service';
import type { TicketAuthorizationUser } from '../ticket-authorization.types';
import type {
  BulkTicketActionDto,
  BulkTicketRefDto,
} from './bulk-ticket-action.dto';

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
  ) {}

  async teams() {
    const teams = await this.prisma.team.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return { teams };
  }

  /** Active members and managers of a team, by name. */
  async people(teamId: number, search = '') {
    const team = await this.prisma.team.findFirst({
      where: { id: teamId, archivedAt: null },
      select: { id: true },
    });
    if (!team) throw new NotFoundException('Team not found');
    if (!search.trim()) return [];
    const found = await this.prisma.user.findMany({
      where: {
        AND: [
          realPersonWhere,
          teamPeopleWhere(teamId),
          {
            status: 'ACTIVE',
            activatedAt: { not: null },
            displayName: { contains: search.trim(), mode: 'insensitive' },
          },
        ],
      },
      select: foundPersonSelect,
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: 20,
    });
    return found.map(foundPerson);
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
        await this.applyOne(user, dto, ref);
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
    ref: BulkTicketRefDto,
  ) {
    const { id: ticketId, expectedUpdatedAt } = ref;
    switch (dto.action) {
      case 'status':
        return this.tickets.updateStatus(
          ticketId,
          user,
          dto.status!,
          dto.resolutionSummary,
          expectedUpdatedAt,
          ref.expectedStatus,
          { message: dto.message },
        );
      case 'priority':
        return this.tickets.update(ticketId, user, {
          priority: dto.priority!,
          expectedUpdatedAt,
          ...(ref.expectedPriority
            ? { base: { priority: ref.expectedPriority } }
            : {}),
        });
      case 'reassign':
        return this.tickets.assign(ticketId, user, {
          ...(dto.teamId !== undefined ? { teamId: dto.teamId } : {}),
          agentId: dto.agentId ?? null,
          ...(dto.reason !== undefined ? { reason: dto.reason } : {}),
          expectedUpdatedAt,
          expectedTeamId: ref.expectedTeamId,
          expectedAgentId: ref.expectedAgentId,
        });
    }
  }
}
