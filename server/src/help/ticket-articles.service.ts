import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TicketArticleState,
  UserRole,
} from '../../generated/prisma/client';
import { notify } from '../notifications/notification-events';
import { PrismaService } from '../prisma/prisma.service';
import {
  lockUser,
  requireActiveActor,
  serializable,
} from '../prisma/transactions';
import { hidePeople } from '../privacy/anonymize';
import { ticketReadWhere } from '../tickets/ticket-access';
import { teamIdsOf, teamPeopleWhere } from '../tickets/ticket-ownership';
import type { HelpActor } from './help-articles.service';
import type { AskForArticleDto } from './ticket-articles.dto';
import {
  ACTIVE_STATES,
  ALREADY_ARTICLE,
  ALREADY_ASKED,
  activeRequestFor,
  earlierArticle,
  endArticleRequest,
  isTaken,
  lockSourceTicket,
  managersToTell,
  mayAskForArticle,
  putDraftAway,
  stageOf,
} from './ticket-articles';

type Db = Prisma.TransactionClient;
const PEOPLE_LIMIT = 200;
const LIST_LIMIT = 100;
const NOT_IN_TEAMS = "Choose someone from this ticket's teams";

const person = { select: { id: true, displayName: true } } as const;
const requestSelect = {
  id: true,
  ticketId: true,
  state: true,
  writerId: true,
  requestedById: true,
  note: true,
  reason: true,
  createdAt: true,
  decidedAt: true,
  writer: person,
  requestedBy: person,
  decidedBy: person,
  article: {
    select: {
      id: true,
      status: true,
      reviewNote: true,
      currentVersion: { select: { title: true } },
      publishedVersion: { select: { title: true } },
    },
  },
  ticket: { select: { title: true } },
} satisfies Prisma.TicketArticleRequestSelect;
type RequestRow = Prisma.TicketArticleRequestGetPayload<{
  select: typeof requestSelect;
}>;

function view(user: HelpActor, row: RequestRow) {
  const stage = stageOf(row);
  const version =
    row.state === TicketArticleState.PUBLISHED
      ? row.article?.publishedVersion
      : row.article?.currentVersion;
  return {
    id: row.id,
    ticketId: row.ticketId,
    ticketTitle: row.ticket.title,
    stage,
    writer: row.writer,
    requestedBy: row.requestedBy,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt,
    createdAt: row.createdAt,
    note: row.note,
    reason: row.reason,
    reviewNote: row.article?.reviewNote ?? null,
    article: row.article && {
      id: row.article.id,
      title: version?.title ?? '',
    },
    mine:
      row.state === TicketArticleState.OPEN &&
      row.writerId === user.id &&
      stage !== 'IN_REVIEW',
  };
}

@Injectable()
export class TicketArticlesService {
  constructor(private readonly prisma: PrismaService) {}

  async forTicket(user: HelpActor, ticketId: number) {
    const ticket = await this.prisma.ticket.findFirst({
      where: { AND: [{ id: ticketId }, ticketReadWhere(user)] },
      select: { anonymizedAt: true },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    const row = await this.prisma.ticketArticleRequest.findFirst({
      where: { ticketId },
      orderBy: { id: 'desc' },
      select: requestSelect,
    });
    const inCharge = await mayAskForArticle(this.prisma, user, ticketId);
    const request = row && view(user, row);
    const active = !!row && ACTIVE_STATES.some((state) => state === row.state);
    const earlier = active ? null : await earlierArticle(this.prisma, ticketId);
    const free = !active && !earlier && !ticket.anonymizedAt;
    return {
      canWrite: free || !!(request?.mine && !request.article),
      canAsk: free && inCharge,
      canAssign: inCharge && request?.stage === 'NEEDS_PERSON',
      article: earlier && {
        id: earlier.id,
        title: earlier.currentVersion?.title ?? '',
      },
      request: ticket.anonymizedAt ? hidePeople(request) : request,
    };
  }

  async people(user: HelpActor, ticketId: number) {
    const ticket = await this.prisma.ticket.findFirst({
      where: { AND: [{ id: ticketId }, ticketReadWhere(user)] },
      select: { assignedAgentId: true },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    const asks = await mayAskForArticle(this.prisma, user, ticketId);
    const writes = await this.prisma.ticketArticleRequest.count({
      where: { ticketId, state: TicketArticleState.OPEN, writerId: user.id },
    });
    if (!asks && !writes) this.refuseManagerOfOtherTeam();
    const found = await this.prisma.user.findMany({
      where: await this.peopleWhere(
        this.prisma,
        ticketId,
        asks ? user.id : null,
      ),
      select: { id: true, displayName: true, jobTitle: true },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: PEOPLE_LIMIT,
    });
    const cycle = await this.prisma.ticketWorkCycle.findFirst({
      where: { ticketId, resolutionSummary: { not: null } },
      orderBy: { sequenceNumber: 'desc' },
      select: { endingAgentId: true, endedById: true },
    });
    const has = (id?: number | null) => found.some((item) => item.id === id);
    const resolver = cycle?.endingAgentId ?? cycle?.endedById;
    const items = found.map((item) => ({
      ...item,
      suggested: has(resolver)
        ? item.id === resolver
          ? 'RESOLVED_IT'
          : null
        : item.id === ticket.assignedAgentId
          ? 'HAS_THE_TICKET'
          : null,
    }));
    return {
      items: [
        ...items.filter((item) => item.suggested),
        ...items.filter((item) => !item.suggested),
      ],
    };
  }

  async mine(user: HelpActor) {
    const written = await this.prisma.ticketArticleRequest.findMany({
      where: {
        state: TicketArticleState.OPEN,
        writerId: user.id,
        OR: [
          { articleId: null },
          { article: { status: { not: 'IN_REVIEW' } } },
        ],
      },
      orderBy: { id: 'asc' },
      take: LIST_LIMIT,
      select: requestSelect,
    });
    const waiting =
      user.role === UserRole.MANAGER
        ? await this.prisma.ticketArticleRequest.findMany({
            where: {
              state: TicketArticleState.OPEN,
              writerId: null,
              OR: [
                { articleId: null },
                { article: { status: { not: 'IN_REVIEW' } } },
              ],
            },
            orderBy: { id: 'asc' },
            take: LIST_LIMIT,
            select: requestSelect,
          })
        : [];
    const handedBack: RequestRow[] = [];
    for (const row of waiting) {
      const told = await managersToTell(this.prisma, row);
      if (!told.length || told.includes(user.id)) handedBack.push(row);
    }
    const items = [...handedBack, ...written].map((row) => view(user, row));
    return { items, total: items.length };
  }

  async ask(user: HelpActor, dto: AskForArticleDto) {
    try {
      await serializable(
        this.prisma,
        async (db) => {
          await lockSourceTicket(db, user, dto.ticketId);
          await requireActiveActor(db, user);
          await this.assertInCharge(db, user, dto.ticketId);
          await this.refuseSecond(db, dto.ticketId);
          await this.requireWriter(db, dto.ticketId, dto.writerId, user.id);
          await db.ticketArticleRequest.create({
            data: {
              ticketId: dto.ticketId,
              requestedById: user.id,
              writerId: dto.writerId,
              note: dto.note || null,
            },
          });
          await this.tellWriter(db, dto.ticketId, dto.writerId, user.id);
        },
        { retry: true },
      );
    } catch (error) {
      if (isTaken(error)) throw new ConflictException(ALREADY_ASKED);
      throw error;
    }
    return this.forTicket(user, dto.ticketId);
  }

  assign(user: HelpActor, id: number, writerId: number) {
    return this.change(user, id, async (db, row) => {
      await this.assertInCharge(db, user, row.ticketId);
      if (stageOf(row) !== 'NEEDS_PERSON')
        throw new ConflictException(
          row.writer
            ? `${row.writer.displayName} already has this article`
            : 'This article is being reviewed',
        );
      await this.requireWriter(db, row.ticketId, writerId, user.id);
      await db.ticketArticleRequest.update({
        where: { id },
        data: { writerId },
      });
      await this.tellWriter(db, row.ticketId, writerId, user.id);
    });
  }

  passOn(user: HelpActor, id: number, writerId: number) {
    return this.change(user, id, async (db, row) => {
      this.assertWriter(user, row);
      if (writerId === user.id)
        throw new BadRequestException('You already have this article');
      await this.requireWriter(db, row.ticketId, writerId, null);
      await db.ticketArticleRequest.update({
        where: { id },
        data: { writerId },
      });
      await this.tellWriter(db, row.ticketId, writerId, user.id);
    });
  }

  notUseful(user: HelpActor, id: number, reason: string) {
    return this.change(user, id, async (db, row) => {
      this.assertWriter(user, row);
      const now = new Date();
      if (row.article) await putDraftAway(db, row.article.id, now);
      await endArticleRequest(db, id, 'NOT_USEFUL', user.id, now, reason);
      if (row.requestedById === null) return;
      await notify(db, await managersToTell(db, row), {
        type: 'ARTICLE_NOT_USEFUL',
        actorUserId: user.id,
        ticketId: row.ticketId,
      });
    });
  }

  private async change(
    user: HelpActor,
    id: number,
    action: (db: Db, row: RequestRow) => Promise<void>,
  ) {
    const ticketId = await serializable(
      this.prisma,
      async (db) => {
        const rows = await db.$queryRaw<
          { id: number }[]
        >`SELECT id FROM "TicketArticleRequest" WHERE id = ${id} FOR UPDATE`;
        if (!rows.length) throw new NotFoundException('Request not found');
        await requireActiveActor(db, user);
        const row = await db.ticketArticleRequest.findUniqueOrThrow({
          where: { id },
          select: requestSelect,
        });
        if (row.state !== TicketArticleState.OPEN)
          throw new ConflictException(
            'This request for an article has already ended',
          );
        await action(db, row);
        return row.ticketId;
      },
      { retry: true },
    );
    return this.forTicket(user, ticketId);
  }

  private assertWriter(user: HelpActor, row: RequestRow) {
    if (row.writerId !== user.id)
      throw new ForbiddenException(
        'Only the person who was asked to write this article can do that',
      );
    if (stageOf(row) === 'IN_REVIEW')
      throw new ConflictException('You already sent this article for review');
  }

  private async assertInCharge(db: Db, user: HelpActor, ticketId: number) {
    if (!(await mayAskForArticle(db, user, ticketId)))
      this.refuseManagerOfOtherTeam();
  }

  private refuseManagerOfOtherTeam(): never {
    throw new ForbiddenException(
      "Only a manager of this ticket's teams can ask for an article",
    );
  }

  private async refuseSecond(db: Db, ticketId: number) {
    const active = await activeRequestFor(db, ticketId);
    if (active?.state === TicketArticleState.OPEN)
      throw new ConflictException(
        active.writer
          ? `${active.writer.displayName} is already writing an article from this ticket`
          : 'The article from this ticket needs another person. Choose someone on the ticket.',
      );
    if (active || (await earlierArticle(db, ticketId)))
      throw new ConflictException(ALREADY_ARTICLE);
  }

  private async peopleWhere(
    db: Db,
    ticketId: number,
    asker: number | null,
  ): Promise<Prisma.UserWhereInput> {
    const teams = await teamIdsOf(db, ticketId);
    return {
      status: 'ACTIVE',
      activatedAt: { not: null },
      role: { in: [UserRole.AGENT, UserRole.MANAGER] },
      OR: [
        ...teams.map((teamId) => teamPeopleWhere(teamId)),
        ...(asker === null ? [] : [{ id: asker }]),
      ],
    };
  }

  private async requireWriter(
    db: Db,
    ticketId: number,
    writerId: number,
    asker: number | null,
  ) {
    await lockUser(db, writerId, 'share');
    const writer = await db.user.findFirst({
      where: {
        AND: [{ id: writerId }, await this.peopleWhere(db, ticketId, asker)],
      },
      select: { id: true },
    });
    if (!writer) throw new BadRequestException(NOT_IN_TEAMS);
  }

  private tellWriter(
    db: Db,
    ticketId: number,
    writerId: number,
    actorUserId: number,
  ) {
    return notify(db, [writerId], {
      type: 'ARTICLE_REQUESTED',
      actorUserId,
      ticketId,
    });
  }
}
