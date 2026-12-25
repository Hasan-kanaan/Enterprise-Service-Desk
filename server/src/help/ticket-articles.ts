import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  HelpArticleStatus,
  Prisma,
  TicketArticleState,
  UserRole,
} from '../../generated/prisma/client';
import { notify } from '../notifications/notification-events';
import { ticketReadWhere } from '../tickets/ticket-access';
import {
  activeManagersOf,
  isInTeam,
  teamIdsOf,
} from '../tickets/ticket-ownership';

type Db = Prisma.TransactionClient;
type Person = { id: number; role: UserRole };

export const ARCHIVED_REASON = 'The article was archived.';

export type TicketArticleStage =
  | 'WRITING'
  | 'NEEDS_PERSON'
  | 'IN_REVIEW'
  | Exclude<TicketArticleState, 'OPEN'>;

export function stageOf(request: {
  state: TicketArticleState;
  writerId: number | null;
  article: { status: HelpArticleStatus } | null;
}): TicketArticleStage {
  if (request.state !== TicketArticleState.OPEN) return request.state;
  if (request.article?.status === HelpArticleStatus.IN_REVIEW)
    return 'IN_REVIEW';
  return request.writerId === null ? 'NEEDS_PERSON' : 'WRITING';
}

export const stageSelect = {
  id: true,
  ticketId: true,
  state: true,
  writerId: true,
  requestedById: true,
  articleId: true,
  article: { select: { id: true, status: true } },
} satisfies Prisma.TicketArticleRequestSelect;

async function managersInCharge(db: Db, ticketId: number) {
  return activeManagersOf(db, await teamIdsOf(db, ticketId));
}

export async function mayAskForArticle(db: Db, user: Person, ticketId: number) {
  if (user.role !== UserRole.MANAGER) return false;
  const managers = await managersInCharge(db, ticketId);
  return !managers.length || managers.includes(user.id);
}

export const ACTIVE_STATES = [
  TicketArticleState.OPEN,
  TicketArticleState.PUBLISHED,
];

export const ALREADY_ARTICLE = 'There is already an article from this ticket';
export const ALREADY_ASKED =
  'Someone else just started an article from this ticket. Reload the ticket to see it.';

export function activeRequestFor(db: Db, ticketId: number) {
  return db.ticketArticleRequest.findFirst({
    where: { ticketId, state: { in: ACTIVE_STATES } },
    select: {
      ...stageSelect,
      writer: { select: { displayName: true } },
    },
  });
}

export function earlierArticle(db: Db, ticketId: number) {
  return db.helpArticle.findFirst({
    where: {
      sourceTicketId: ticketId,
      status: { not: HelpArticleStatus.ARCHIVED },
    },
    orderBy: { id: 'desc' },
    select: { id: true, currentVersion: { select: { title: true } } },
  });
}

export async function lockSourceTicket(db: Db, user: Person, ticketId: number) {
  await db.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${ticketId} FOR UPDATE`;
  const ticket = await db.ticket.findFirst({
    where: { AND: [{ id: ticketId }, ticketReadWhere(user)] },
    select: { anonymizedAt: true },
  });
  if (!ticket) throw new NotFoundException('Ticket not found');
  if (ticket.anonymizedAt)
    throw new ConflictException(
      'This ticket is anonymized, so there is nothing left to write from',
    );
}

export function isTaken(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

export async function managersToTell(
  db: Db,
  request: { ticketId: number; requestedById: number | null },
) {
  const managers = await managersInCharge(db, request.ticketId);
  const asker =
    request.requestedById === null
      ? null
      : await db.user.findFirst({
          where: {
            id: request.requestedById,
            role: UserRole.MANAGER,
            status: 'ACTIVE',
            activatedAt: { not: null },
          },
          select: { id: true },
        });
  return asker && (!managers.length || managers.includes(asker.id))
    ? [asker.id]
    : managers;
}

export function openRequestFor(
  db: Db,
  where: { ticketId: number } | { articleId: number },
) {
  return db.ticketArticleRequest.findFirst({
    where: { ...where, state: TicketArticleState.OPEN },
    select: stageSelect,
  });
}

export async function tellNeedsPerson(
  db: Db,
  request: { ticketId: number; requestedById: number | null },
) {
  await notify(db, await managersToTell(db, request), {
    type: 'ARTICLE_NEEDS_PERSON',
    actorUserId: null,
    ticketId: request.ticketId,
  });
}

export async function tellReady(
  db: Db,
  request: { ticketId: number; requestedById: number | null },
  submittedBy: number,
) {
  const managers = await managersInCharge(db, request.ticketId);
  await notify(
    db,
    (managers.length ? managers : await managersToTell(db, request)).filter(
      (id) => id !== submittedBy,
    ),
    {
      type: 'ARTICLE_READY',
      actorUserId: null,
      ticketId: request.ticketId,
    },
  );
}

export async function handBackArticles(
  db: Db,
  userId: number,
  leftTeamId?: number,
) {
  const requests = await db.ticketArticleRequest.findMany({
    where: {
      state: TicketArticleState.OPEN,
      OR: [{ writerId: userId }, { writerId: null, requestedById: userId }],
    },
    select: stageSelect,
    orderBy: { id: 'asc' },
  });
  for (const request of requests) {
    if (leftTeamId !== undefined) {
      const teams = await teamIdsOf(db, request.ticketId);
      if (!teams.includes(leftTeamId)) continue;
      if (request.writerId === userId) {
        let stays = false;
        for (const teamId of teams)
          stays ||= await isInTeam(db, teamId, userId);
        if (stays) continue;
      }
    }
    if (request.writerId === userId)
      await db.ticketArticleRequest.update({
        where: { id: request.id },
        data: { writerId: null },
      });
    else if ((await managersToTell(db, request)).includes(userId)) continue;
    if (request.article?.status !== HelpArticleStatus.IN_REVIEW)
      await tellNeedsPerson(db, request);
  }
}

export async function putDraftAway(db: Db, articleId: number, now: Date) {
  const article = await db.helpArticle.findUniqueOrThrow({
    where: { id: articleId },
    select: { publishedVersionId: true, status: true },
  });
  if (article.status === HelpArticleStatus.ARCHIVED) return;
  await db.helpArticle.update({
    where: { id: articleId },
    data:
      article.publishedVersionId === null
        ? {
            status: HelpArticleStatus.ARCHIVED,
            archivedAt: now,
            reviewNote: null,
          }
        : {
            status: HelpArticleStatus.PUBLISHED,
            currentVersionId: article.publishedVersionId,
            reviewNote: null,
          },
  });
}

export async function endArticleRequest(
  db: Db,
  id: number,
  state: Exclude<TicketArticleState, 'OPEN'>,
  decidedById: number | null,
  now: Date,
  reason: string | null = null,
) {
  await db.ticketArticleRequest.update({
    where: { id },
    data: { state, reason, decidedById, decidedAt: now },
  });
}

export async function forgetArticleRequests(
  db: Db,
  ticketId: number,
  now: Date,
) {
  const requests = await db.ticketArticleRequest.findMany({
    where: { ticketId },
    select: { id: true },
  });
  if (!requests.length) return;
  const fromTicket = { requestId: { in: requests.map(({ id }) => id) } };
  await db.ticketArticleRequest.updateMany({
    where: { ticketId, state: TicketArticleState.OPEN },
    data: { state: TicketArticleState.ENDED, decidedAt: now },
  });
  await db.ticketArticleRequest.updateMany({
    where: { ticketId },
    data: { note: null, reason: null },
  });
  const articles = await db.helpArticle.findMany({
    where: { versions: { some: fromTicket } },
    select: {
      id: true,
      status: true,
      publishedVersionId: true,
      currentVersion: { select: { requestId: true } },
    },
  });
  const ids = new Set(requests.map(({ id }) => id));
  for (const article of articles) {
    if (article.publishedVersionId === null) {
      await db.helpArticle.update({
        where: { id: article.id },
        data: { currentVersionId: null },
      });
      await db.helpArticle.delete({ where: { id: article.id } });
      continue;
    }
    const requestId = article.currentVersion?.requestId ?? null;
    if (requestId !== null && ids.has(requestId))
      await db.helpArticle.update({
        where: { id: article.id },
        data: {
          currentVersionId: article.publishedVersionId,
          reviewNote: null,
          ...(article.status === HelpArticleStatus.ARCHIVED
            ? {}
            : { status: HelpArticleStatus.PUBLISHED }),
        },
      });
  }
  await db.helpArticleVersion.deleteMany({
    where: { ...fromTicket, currentOf: null, publishedOf: null },
  });
}
