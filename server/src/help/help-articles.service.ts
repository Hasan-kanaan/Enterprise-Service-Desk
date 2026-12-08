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
import { PrismaService } from '../prisma/prisma.service';
import { ratingVisibleWhere } from '../tickets/ticket-rating.service';
import { requireActiveActor, serializable } from '../prisma/transactions';
import { recordAudit } from '../audit/audit';
import { listPage, listWindow, after } from '../common/list-query';
import {
  CreateHelpArticleDto,
  ListHelpArticlesQuery,
  UpdateHelpArticleDto,
} from './help-articles.dto';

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
  constructor(private readonly prisma: PrismaService) {}

  async list(user: HelpActor, query: ListHelpArticlesQuery) {
    const { limit, position, search } = listWindow(query, false);
    const support = isSupport(user.role);
    if (query.status && !support)
      throw new ForbiddenException('Only support staff can filter by status');
    const titleField =
      support && query.status !== 'PUBLISHED'
        ? 'currentVersion'
        : 'publishedVersion';
    const where: Prisma.HelpArticleWhereInput = {
      AND: [
        !support || query.status === 'PUBLISHED'
          ? liveWhere
          : query.status
            ? { status: query.status }
            : {},
        query.categoryId ? { categoryId: query.categoryId } : {},
        search
          ? {
              [titleField]: {
                OR: [
                  { title: { contains: search, mode: 'insensitive' } },
                  { body: { contains: search, mode: 'insensitive' } },
                ],
              },
            }
          : {},
        after(position),
      ],
    };
    const rows = await this.prisma.helpArticle.findMany({
      where,
      take: limit + 1,
      orderBy: { id: 'desc' },
      select: summarySelect,
    });
    const counts = support
      ? await this.feedbackCounts(rows.map((row) => row.id))
      : new Map<number, { helpful: number; notHelpful: number }>();
    return listPage(
      rows.map((row) => ({
        ...this.summary(user, row),
        ...(support
          ? { feedback: counts.get(row.id) ?? { helpful: 0, notHelpful: 0 } }
          : {}),
      })),
      limit,
      false,
    );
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
    };
  }

  create(user: HelpActor, dto: CreateHelpArticleDto) {
    this.assertSupport(user);
    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, user);
      await this.checkCategory(db, dto.categoryId);
      await this.checkSourceTicket(db, user, dto.sourceTicketId);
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
        },
      });
      await db.helpArticle.update({
        where: { id: article.id },
        data: { currentVersionId: version.id },
      });
      return { id: article.id };
    }).then(({ id }) => this.get(user, id));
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
      await db.helpArticle.update({
        where: { id },
        data: {
          status: 'IN_REVIEW',
          submittedAt: new Date(),
          reviewNote: null,
        },
      });
    });
  }

  publish(user: HelpActor, id: number) {
    this.assertManager(user);
    return this.mutate(user, id, async (db, article) => {
      if (article.status !== 'DRAFT' && article.status !== 'IN_REVIEW')
        throw new ConflictException(
          'Only drafts or articles in review can be published',
        );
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
      await db.helpArticle.update({
        where: { id },
        data: { status: 'DRAFT', reviewNote: note },
      });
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
      await auditArticle(db, article, 'article.archived', 'ARCHIVED');
    });
  }

  restore(user: HelpActor, id: number) {
    this.assertManager(user);
    return this.mutate(user, id, async (db, article) => {
      if (article.status !== 'ARCHIVED')
        throw new ConflictException('Only archived articles can be restored');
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
      await this.addVersion(db, article, user, old.title, old.body);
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
  ) {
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
    return serializable(this.prisma, async (db) => {
      const rows = await db.$queryRaw<
        { id: number }[]
      >`SELECT id FROM "HelpArticle" WHERE id = ${id} FOR UPDATE`;
      if (!rows.length) throw new NotFoundException('Article not found');
      await requireActiveActor(db, user);
      const article = await db.helpArticle.findUniqueOrThrow({ where: { id } });
      await action(db, article);
    }).then(() => this.get(user, id));
  }

  /** A draft can only come from a resolved or closed ticket the author worked on. */
  private async checkSourceTicket(
    db: Db,
    user: HelpActor,
    ticketId?: number | null,
  ) {
    if (!ticketId) return;
    const ticket = await db.ticket.findFirst({
      where: {
        id: ticketId,
        status: { in: ['RESOLVED', 'CLOSED'] },
        ...ratingVisibleWhere(user),
      },
      select: { id: true },
    });
    if (!ticket)
      throw new BadRequestException(
        'Source ticket not found, not resolved, or not one you worked on',
      );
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
