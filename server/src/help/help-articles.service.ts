import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  HelpArticleStatus,
  Prisma,
  UserRole,
} from '../../generated/prisma/client';
import { paged, pageWindow } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { notify } from '../notifications/notification-events';
import { contactDetails } from '../ai/ai-contract';
import { requireActiveActor, serializable } from '../prisma/transactions';
import { recordAudit } from '../audit/audit';
import { listPage, listWindow, after } from '../common/list-query';
import {
  CreateHelpArticleDto,
  ListHelpArticlesQuery,
  UpdateHelpArticleDto,
} from './help-articles.dto';
import {
  HELP_SEARCH_MAX_RESULTS,
  readHelpSearchCursor,
  writeHelpSearchCursor,
} from './help-search-cursor';
import { HelpSearchService } from './help-search.service';
import type { ImproveArticleDto } from './ticket-articles.dto';
import {
  ARCHIVED_REASON,
  endArticleRequest,
  ALREADY_ARTICLE,
  ALREADY_ASKED,
  activeRequestFor,
  earlierArticle,
  isTaken,
  lockSourceTicket,
  openRequestFor,
  putDraftAway,
  stageOf,
  stageSelect,
  tellNeedsPerson,
  tellReady,
} from './ticket-articles';

type Db = Prisma.TransactionClient;
export type HelpActor = {
  id: number;
  role: UserRole;
  sessionVersion?: number;
};

export const isSupport = (role: UserRole) =>
  role === UserRole.AGENT || role === UserRole.MANAGER;

const versionSelect = {
  id: true,
  versionNumber: true,
  title: true,
  body: true,
  createdAt: true,
  createdBy: { select: { id: true, displayName: true } },
} satisfies Prisma.HelpArticleVersionSelect;

const summarySelect = {
  id: true,
  status: true,
  categoryId: true,
  createdAt: true,
  updatedAt: true,
  publishedAt: true,
  author: { select: { id: true, displayName: true } },
  currentVersion: { select: { id: true, title: true } },
  publishedVersion: { select: { id: true, title: true } },
} satisfies Prisma.HelpArticleSelect;

/** Readers see live articles: published content that isn't archived. */
const liveWhere: Prisma.HelpArticleWhereInput = {
  publishedVersionId: { not: null },
  status: { not: HelpArticleStatus.ARCHIVED },
};

@Injectable()
export class HelpArticlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly search: HelpSearchService,
  ) {}

  async list(user: HelpActor, query: ListHelpArticlesQuery) {
    const support = isSupport(user.role);
    if (query.status && !support)
      throw new ForbiddenException('Only support staff can filter by status');
    const published = !support || query.status === 'PUBLISHED';
    const where: Prisma.HelpArticleWhereInput = {
      AND: [
        published ? liveWhere : query.status ? { status: query.status } : {},
        query.categoryId ? { categoryId: query.categoryId } : {},
      ],
    };
    const text = query.search?.trim();
    if (text) return this.searchPage(user, query, text, published, where);
    if (query.page !== undefined) {
      const { page, pageSize, skip, take } = pageWindow(query);
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.helpArticle.count({ where }),
        this.prisma.helpArticle.findMany({
          where,
          skip,
          take,
          orderBy: { id: 'desc' },
          select: summarySelect,
        }),
      ]);
      return paged(await this.listItems(user, rows), total, { page, pageSize });
    }
    const { limit, position } = listWindow(query, false);
    const rows = await this.prisma.helpArticle.findMany({
      where: { AND: [where, after(position)] },
      take: limit + 1,
      orderBy: { id: 'desc' },
      select: summarySelect,
    });
    return listPage(await this.listItems(user, rows), limit, false);
  }

  private async searchPage(
    user: HelpActor,
    query: ListHelpArticlesQuery,
    text: string,
    published: boolean,
    where: Prisma.HelpArticleWhereInput,
  ) {
    const { categoryId } = query;
    if (query.page !== undefined) {
      const { page, pageSize, skip, take } = pageWindow({
        page: query.page,
        pageSize: query.pageSize,
        search: text,
      });
      const matches = await this.search.find(text, {
        published,
        status: query.status,
        categoryId,
      });
      const listed = matches.slice(0, HELP_SEARCH_MAX_RESULTS);
      return {
        ...paged(
          await this.inOrder(user, where, listed.slice(skip, skip + take)),
          listed.length,
          { page, pageSize },
        ),
        capped: matches.length > listed.length,
      };
    }
    const { limit } = listWindow({ limit: query.limit, search: text }, false);
    const cursorScope = {
      search: text,
      tab: published ? 'PUBLISHED' : (query.status ?? 'ALL'),
      categoryId,
    };
    const seen = readHelpSearchCursor(cursorScope, query.cursor);
    const shown = new Set(seen);
    const matches = await this.search.find(text, {
      published,
      status: query.status,
      categoryId,
    });
    const waiting = matches.filter((id) => !shown.has(id));
    const left = HELP_SEARCH_MAX_RESULTS - seen.length;
    const page = waiting.slice(0, Math.min(limit, left));
    const hasMore = waiting.length > page.length && left > page.length;
    return {
      items: await this.inOrder(user, where, page),
      hasMore,
      nextCursor: hasMore
        ? writeHelpSearchCursor(cursorScope, [...seen, ...page])
        : null,
      capped: !hasMore && waiting.length > page.length,
    };
  }

  private async inOrder(
    user: HelpActor,
    where: Prisma.HelpArticleWhereInput,
    ids: number[],
  ) {
    const rows = await this.prisma.helpArticle.findMany({
      where: { AND: [where, { id: { in: ids } }] },
      select: summarySelect,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return this.listItems(
      user,
      ids.flatMap((id) => byId.get(id) ?? []),
    );
  }

  private async listItems(
    user: HelpActor,
    rows: Prisma.HelpArticleGetPayload<{ select: typeof summarySelect }>[],
  ) {
    if (!isSupport(user.role))
      return rows.map((row) => this.summary(user, row));
    const counts = await this.feedbackCounts(rows.map((row) => row.id));
    return rows.map((row) => ({
      ...this.summary(user, row),
      feedback: counts.get(row.id) ?? { helpful: 0, notHelpful: 0 },
    }));
  }

  private async feedbackCounts(articleIds: number[]) {
    const counts = new Map<number, { helpful: number; notHelpful: number }>();
    if (!articleIds.length) return counts;
    const groups = await this.prisma.helpArticleFeedback.groupBy({
      by: ['articleId', 'helpful'],
      where: { articleId: { in: articleIds } },
      _count: { _all: true },
    });
    for (const group of groups) {
      const entry = counts.get(group.articleId) ?? {
        helpful: 0,
        notHelpful: 0,
      };
      if (group.helpful) entry.helpful = group._count._all;
      else entry.notHelpful = group._count._all;
      counts.set(group.articleId, entry);
    }
    return counts;
  }

  /** Records or changes this person's "Was this helpful?" answer. */
  async feedback(
    user: HelpActor,
    id: number,
    helpful: boolean,
    fromSuggestion = false,
  ) {
    await serializable(this.prisma, async (db) => {
      await requireActiveActor(db, user);
      const article = await db.helpArticle.findFirst({
        where: { id, ...liveWhere },
        select: { id: true },
      });
      if (!article) throw new NotFoundException('Article not found');
      await db.helpArticleFeedback.upsert({
        where: { articleId_userId: { articleId: id, userId: user.id } },
        create: { articleId: id, userId: user.id, helpful, fromSuggestion },
        // Once answered from a suggestion, it stays counted that way.
        update: fromSuggestion ? { helpful, fromSuggestion } : { helpful },
      });
    });
    return { helpful };
  }

  private summary(
    user: HelpActor,
    row: Prisma.HelpArticleGetPayload<{ select: typeof summarySelect }>,
  ) {
    const reader = !isSupport(user.role);
    return {
      id: row.id,
      title: reader
        ? row.publishedVersion!.title
        : (row.currentVersion?.title ?? row.publishedVersion?.title ?? ''),
      categoryId: row.categoryId,
      publishedAt: row.publishedAt,
      updatedAt: row.updatedAt,
      ...(reader
        ? {}
        : {
            status: row.status,
            live: row.publishedVersion !== null && row.status !== 'ARCHIVED',
            author: row.author,
          }),
    };
  }

  async get(user: HelpActor, id: number) {
    const article = await this.prisma.helpArticle.findUnique({
      where: { id },
      select: {
        ...summarySelect,
        reviewNote: true,
        sourceTicketId: true,
        submittedAt: true,
        submittedBy: { select: { id: true, displayName: true } },
        archivedAt: true,
        publishedBy: { select: { id: true, displayName: true } },
        currentVersion: { select: versionSelect },
        publishedVersion: { select: versionSelect },
      },
    });
    const live =
      article?.publishedVersion &&
      article.status !== HelpArticleStatus.ARCHIVED;
    if (!article || (!isSupport(user.role) && !live))
      throw new NotFoundException('Article not found');
    const published = article.publishedVersion;
    const mine = await this.prisma.helpArticleFeedback.findUnique({
      where: { articleId_userId: { articleId: id, userId: user.id } },
      select: { helpful: true },
    });
    const myFeedback = mine?.helpful ?? null;
    if (!isSupport(user.role))
      return {
        id: article.id,
        title: published!.title,
        body: published!.body,
        categoryId: article.categoryId,
        publishedAt: article.publishedAt,
        updatedAt: published!.createdAt,
        myFeedback,
      };
    const feedback = (await this.feedbackCounts([id])).get(id) ?? {
      helpful: 0,
      notHelpful: 0,
    };
    return {
      id: article.id,
      status: article.status,
      live: Boolean(live),
      categoryId: article.categoryId,
      sourceTicketId: article.sourceTicketId,
      reviewNote: article.reviewNote,
      author: article.author,
      submittedAt: article.submittedAt,
      submittedBy: article.submittedBy,
      publishedAt: article.publishedAt,
      publishedBy: article.publishedBy,
      archivedAt: article.archivedAt,
      createdAt: article.createdAt,
      updatedAt: article.updatedAt,
      current: article.currentVersion,
      published,
      canPublish: user.role === UserRole.MANAGER,
      myFeedback,
      feedback,
      ticketRequest: await this.ticketRequest(user, id),
    };
  }

  private async ticketRequest(user: HelpActor, articleId: number) {
    const [row] = await this.prisma.ticketArticleRequest.findMany({
      where: { articleId },
      orderBy: [{ state: 'asc' }, { id: 'desc' }],
      take: 1,
      select: {
        ...stageSelect,
        reason: true,
        writer: { select: { id: true, displayName: true } },
        ticket: {
          select: {
            status: true,
            ratings: {
              where: { clearedAt: null },
              take: 1,
              select: { score: true },
            },
          },
        },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      ticketId: row.ticketId,
      ticketStatus: row.ticket.status,
      stage: stageOf(row),
      reason: row.reason,
      writer: row.writer,
      ...(user.role === UserRole.MANAGER
        ? { rating: row.ticket.ratings[0]?.score ?? null }
        : {}),
    };
  }

  async contactDetails(user: HelpActor, id: number) {
    this.assertSupport(user);
    const article = await this.prisma.helpArticle.findUnique({
      where: { id },
      select: { currentVersion: { select: { title: true, body: true } } },
    });
    if (!article?.currentVersion)
      throw new NotFoundException('Article not found');
    const { title, body } = article.currentVersion;
    return { found: contactDetails(`${title}\n${body}`) };
  }

  create(user: HelpActor, dto: CreateHelpArticleDto) {
    this.assertSupport(user);
    return this.orTaken(
      serializable(
        this.prisma,
        async (db) => {
          await requireActiveActor(db, user);
          await this.checkCategory(db, dto.categoryId);
          const request = dto.sourceTicketId
            ? await this.requestToWrite(db, user, dto.sourceTicketId)
            : null;
          if (request && request.articleId !== null)
            throw new ConflictException(
              'You already started this article; reload before editing',
            );
          const article = await db.helpArticle.create({
            data: {
              authorId: user.id,
              categoryId: dto.categoryId ?? null,
              sourceTicketId: dto.sourceTicketId ?? null,
            },
          });
          const version = await db.helpArticleVersion.create({
            data: {
              articleId: article.id,
              versionNumber: 1,
              title: dto.title,
              body: dto.body,
              createdById: user.id,
              requestId: request?.id ?? null,
            },
          });
          await db.helpArticle.update({
            where: { id: article.id },
            data: { currentVersionId: version.id },
          });
          if (request)
            await db.ticketArticleRequest.update({
              where: { id: request.id },
              data: { articleId: article.id },
            });
          return { id: article.id };
        },
        { retry: true },
      ),
    ).then(({ id }) => this.get(user, id));
  }

  improve(user: HelpActor, dto: ImproveArticleDto) {
    return this.orTaken(
      this.mutate(user, dto.articleId, async (db, article) => {
        const request = await this.requestToWrite(db, user, dto.ticketId);
        if (
          article.status !== 'PUBLISHED' ||
          article.publishedVersionId !== article.currentVersionId
        )
          throw new ConflictException(
            'Someone is already changing this article. Wait until it is published, or write a new one.',
          );
        if (article.currentVersionId !== dto.expectedVersionId)
          throw new ConflictException(
            'Someone saved a newer version; reload before editing',
          );
        await this.checkCategory(db, dto.categoryId);
        if (request.articleId !== null)
          await putDraftAway(db, request.articleId, new Date());
        await db.ticketArticleRequest.update({
          where: { id: request.id },
          data: { articleId: article.id },
        });
        await this.addVersion(db, article, user, dto.title, dto.body);
        await db.helpArticle.update({
          where: { id: article.id },
          data: { categoryId: dto.categoryId ?? null, status: 'DRAFT' },
        });
      }),
    );
  }

  update(user: HelpActor, id: number, dto: UpdateHelpArticleDto) {
    return this.mutate(user, id, async (db, article) => {
      if (article.status === 'ARCHIVED')
        throw new ConflictException('Restore the article before editing it');
      if (article.status === 'IN_REVIEW' && user.role !== UserRole.MANAGER)
        throw new ConflictException(
          'This article is in review; a manager must request changes first',
        );
      if (article.currentVersionId !== dto.expectedVersionId)
        throw new ConflictException(
          'Someone saved a newer version; reload before editing',
        );
      await this.checkCategory(db, dto.categoryId);
      await this.addVersion(db, article, user, dto.title, dto.body);
      await db.helpArticle.update({
        where: { id },
        data: {
          categoryId: dto.categoryId ?? null,
          ...(article.status === 'PUBLISHED' ? { status: 'DRAFT' } : {}),
        },
      });
    });
  }

  submit(user: HelpActor, id: number) {
    return this.mutate(user, id, async (db, article) => {
      if (article.status !== 'DRAFT')
        throw new ConflictException('Only drafts can be sent for review');
      const request = await openRequestFor(db, { articleId: id });
      await db.helpArticle.update({
        where: { id },
        data: {
          status: 'IN_REVIEW',
          submittedAt: new Date(),
          submittedById: user.id,
          reviewNote: null,
        },
      });
      if (request) await tellReady(db, request, user.id);
    });
  }

  publish(user: HelpActor, id: number) {
    this.assertManager(user);
    return this.mutate(user, id, async (db, article) => {
      if (article.status !== 'DRAFT' && article.status !== 'IN_REVIEW')
        throw new ConflictException(
          'Only drafts or articles in review can be published',
        );
      const request = await openRequestFor(db, { articleId: id });
      await db.helpArticle.update({
        where: { id },
        data: {
          status: 'PUBLISHED',
          publishedVersionId: article.currentVersionId,
          publishedAt: new Date(),
          publishedById: user.id,
          reviewNote: null,
        },
      });
      if (request) {
        await endArticleRequest(
          db,
          request.id,
          'PUBLISHED',
          user.id,
          new Date(),
        );
        await db.helpArticleVersion.update({
          where: { id: article.currentVersionId! },
          data: { requestId: null },
        });
      }
      // The stored embedding is for the old text; the worker recomputes it.
      await db.helpArticleEmbedding.deleteMany({ where: { articleId: id } });
      await auditArticle(db, article, 'article.published', 'PUBLISHED');
    });
  }

  requestChanges(user: HelpActor, id: number, note: string) {
    this.assertManager(user);
    return this.mutate(user, id, async (db, article) => {
      if (article.status !== 'IN_REVIEW')
        throw new ConflictException('Only articles in review can be sent back');
      const request = await openRequestFor(db, { articleId: id });
      await db.helpArticle.update({
        where: { id },
        data: { status: 'DRAFT', reviewNote: note },
      });
      if (!request) return;
      if (request.writerId === null) await tellNeedsPerson(db, request);
      else
        await notify(db, [request.writerId], {
          type: 'ARTICLE_SENT_BACK',
          actorUserId: user.id,
          ticketId: request.ticketId,
        });
    });
  }

  reject(user: HelpActor, id: number, reason: string) {
    this.assertManager(user);
    return this.mutate(user, id, async (db, article) => {
      const request = await openRequestFor(db, { articleId: id });
      if (!request || article.status !== 'IN_REVIEW')
        throw new ConflictException(
          'Only an article from a ticket that is in review can be rejected',
        );
      await putDraftAway(db, id, new Date());
      await this.endRejected(db, request, user.id, reason);
    });
  }

  private async endRejected(
    db: Db,
    request: { id: number; ticketId: number; writerId: number | null },
    actorUserId: number,
    reason: string,
  ) {
    await endArticleRequest(
      db,
      request.id,
      'REJECTED',
      actorUserId,
      new Date(),
      reason,
    );
    await notify(db, [request.writerId], {
      type: 'ARTICLE_REJECTED',
      actorUserId,
      ticketId: request.ticketId,
    });
  }

  archive(user: HelpActor, id: number) {
    this.assertManager(user);
    return this.mutate(user, id, async (db, article) => {
      if (article.status === 'ARCHIVED')
        throw new ConflictException('Article is already archived');
      await db.helpArticle.update({
        where: { id },
        data: { status: 'ARCHIVED', archivedAt: new Date() },
      });
      const request = await openRequestFor(db, { articleId: id });
      if (request)
        await this.endRejected(db, request, user.id, ARCHIVED_REASON);
      await db.ticketArticleRequest.updateMany({
        where: { articleId: id, state: 'PUBLISHED' },
        data: { state: 'ARCHIVED' },
      });
      await auditArticle(db, article, 'article.archived', 'ARCHIVED');
    });
  }

  restore(user: HelpActor, id: number) {
    this.assertManager(user);
    return this.mutate(user, id, async (db, article) => {
      if (article.status !== 'ARCHIVED')
        throw new ConflictException('Only archived articles can be restored');
      await this.bringBackRequests(db, article);
      const live =
        article.publishedVersionId !== null &&
        article.publishedVersionId === article.currentVersionId;
      await db.helpArticle.update({
        where: { id },
        data: { status: live ? 'PUBLISHED' : 'DRAFT', archivedAt: null },
      });
      await auditArticle(
        db,
        article,
        'article.restored',
        live ? 'PUBLISHED' : 'DRAFT',
      );
    });
  }

  async versions(user: HelpActor, id: number) {
    this.assertSupport(user);
    const article = await this.prisma.helpArticle.findUnique({
      where: { id },
      select: {
        currentVersionId: true,
        publishedVersionId: true,
        versions: {
          orderBy: { versionNumber: 'desc' },
          select: {
            id: true,
            versionNumber: true,
            title: true,
            createdAt: true,
            createdBy: { select: { id: true, displayName: true } },
          },
        },
      },
    });
    if (!article) throw new NotFoundException('Article not found');
    return article.versions.map((version) => ({
      ...version,
      current: version.id === article.currentVersionId,
      published: version.id === article.publishedVersionId,
    }));
  }

  async version(user: HelpActor, id: number, versionId: number) {
    this.assertSupport(user);
    const version = await this.prisma.helpArticleVersion.findFirst({
      where: { id: versionId, articleId: id },
      select: versionSelect,
    });
    if (!version) throw new NotFoundException('Version not found');
    return version;
  }

  restoreVersion(user: HelpActor, id: number, versionId: number) {
    return this.mutate(user, id, async (db, article) => {
      if (article.status === 'ARCHIVED')
        throw new ConflictException('Restore the article before editing it');
      if (article.status === 'IN_REVIEW' && user.role !== UserRole.MANAGER)
        throw new ConflictException(
          'This article is in review; a manager must request changes first',
        );
      const old = await db.helpArticleVersion.findFirst({
        where: { id: versionId, articleId: id },
      });
      if (!old) throw new NotFoundException('Version not found');
      if (old.id === article.currentVersionId)
        throw new BadRequestException('That is already the current version');
      await this.addVersion(
        db,
        article,
        user,
        old.title,
        old.body,
        old.requestId,
      );
      if (article.status === 'PUBLISHED')
        await db.helpArticle.update({
          where: { id },
          data: { status: 'DRAFT' },
        });
    });
  }

  private async addVersion(
    db: Db,
    article: { id: number },
    user: HelpActor,
    title: string,
    body: string,
    copiedFromRequestId: number | null = null,
  ) {
    const request = await openRequestFor(db, { articleId: article.id });
    const last = await db.helpArticleVersion.findFirstOrThrow({
      where: { articleId: article.id },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });
    const version = await db.helpArticleVersion.create({
      data: {
        articleId: article.id,
        versionNumber: last.versionNumber + 1,
        title,
        body,
        createdById: user.id,
        requestId: request?.id ?? copiedFromRequestId,
      },
    });
    await db.helpArticle.update({
      where: { id: article.id },
      data: { currentVersionId: version.id },
    });
  }

  private mutate(
    user: HelpActor,
    id: number,
    action: (
      db: Db,
      article: Prisma.HelpArticleGetPayload<object>,
    ) => Promise<void>,
  ) {
    this.assertSupport(user);
    return serializable(
      this.prisma,
      async (db) => {
        const rows = await db.$queryRaw<
          { id: number }[]
        >`SELECT id FROM "HelpArticle" WHERE id = ${id} FOR UPDATE`;
        if (!rows.length) throw new NotFoundException('Article not found');
        await requireActiveActor(db, user);
        const article = await db.helpArticle.findUniqueOrThrow({
          where: { id },
        });
        await action(db, article);
      },
      { retry: true },
    ).then(() => this.get(user, id));
  }

  private async requestToWrite(db: Db, user: HelpActor, ticketId: number) {
    await lockSourceTicket(db, user, ticketId);
    const active = await activeRequestFor(db, ticketId);
    if (!active) {
      if (await earlierArticle(db, ticketId))
        throw new ConflictException(ALREADY_ARTICLE);
      return db.ticketArticleRequest.create({
        data: { ticketId, writerId: user.id },
        select: stageSelect,
      });
    }
    const stage = stageOf(active);
    if (stage === 'PUBLISHED') throw new ConflictException(ALREADY_ARTICLE);
    if (stage === 'NEEDS_PERSON')
      throw new ConflictException(
        'A manager is choosing who writes the article from this ticket',
      );
    if (active.writerId !== user.id)
      throw new ConflictException(
        `${active.writer?.displayName ?? 'Someone else'} is already writing an article from this ticket`,
      );
    if (stage === 'IN_REVIEW')
      throw new ConflictException('You already sent this article for review');
    return active;
  }

  private async bringBackRequests(
    db: Db,
    article: { id: number; sourceTicketId: number | null },
  ) {
    const archived = await db.ticketArticleRequest.findMany({
      where: { articleId: article.id, state: 'ARCHIVED' },
      select: { id: true, ticketId: true },
    });
    const ticketIds = [
      ...archived.map(({ ticketId }) => ticketId),
      ...(article.sourceTicketId === null ? [] : [article.sourceTicketId]),
    ];
    for (const ticketId of ticketIds)
      if (
        (await activeRequestFor(db, ticketId)) ||
        (await earlierArticle(db, ticketId))
      )
        throw new ConflictException(
          `There is already another article from ticket #${ticketId}`,
        );
    for (const { id } of archived)
      await db.ticketArticleRequest.update({
        where: { id },
        data: { state: 'PUBLISHED' },
      });
  }

  private async orTaken<T>(result: Promise<T>) {
    try {
      return await result;
    } catch (error) {
      if (isTaken(error)) throw new ConflictException(ALREADY_ASKED);
      throw error;
    }
  }

  private async checkCategory(db: Db, categoryId?: number | null) {
    if (!categoryId) return;
    const category = await db.ticketCategory.findUnique({
      where: { id: categoryId },
    });
    if (!category) throw new BadRequestException('Category not found');
  }

  private assertSupport(user: HelpActor) {
    if (!isSupport(user.role))
      throw new ForbiddenException(
        'Only agents and managers can edit articles',
      );
  }

  private assertManager(user: HelpActor) {
    if (user.role !== UserRole.MANAGER)
      throw new ForbiddenException('Only managers can review and publish');
  }
}

/** Publishing, archiving and restoring change what employees can read. */
async function auditArticle(
  db: Db,
  article: { id: number; status: string; currentVersionId: number | null },
  action: string,
  status: string,
) {
  const version = article.currentVersionId
    ? await db.helpArticleVersion.findUnique({
        where: { id: article.currentVersionId },
        select: { title: true, versionNumber: true },
      })
    : null;
  await recordAudit(db, {
    action,
    entityType: 'HelpArticle',
    entityId: article.id,
    entityLabel: version?.title ?? `Article ${article.id}`,
    before: { status: article.status },
    after: { status },
    details: version ? { version: version.versionNumber } : undefined,
  });
}
