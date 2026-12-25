import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { recordAudit } from '../audit/audit';
import { randomUUID } from 'node:crypto';
import {
  CompanyKnowledgeAudience,
  Prisma,
  UserRole,
  type CompanyKnowledgeVersionStatus,
} from '../../generated/prisma/client';
import { paged, PageQuery, pageWindow } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor } from '../prisma/transactions';
import { CompanyKnowledgeEmbeddingProvider } from './company-knowledge-embedding.provider';
import { CompanyKnowledgeStorage } from './company-knowledge.storage';
import {
  chunkCompanyKnowledgeMarkdown,
  COMPANY_KNOWLEDGE_CHUNKER_ALGORITHM,
  COMPANY_KNOWLEDGE_CHUNKER_VERSION,
  companyKnowledgeChunkerConfigHash,
  DEFAULT_COMPANY_KNOWLEDGE_CHUNKER_CONFIG,
  type CompanyKnowledgeChunkDraft,
} from './company-knowledge-chunker';
import {
  assertSameCompanyKnowledgeFigures,
  CompanyKnowledgeMarkdownMarkerError,
  parseCompanyKnowledgeFigureBlocks,
  type CompanyKnowledgeFigureBlock,
} from './company-knowledge-markdown-figures';
import { CompanyKnowledgeUpload } from './company-knowledge-upload.interceptor';
import {
  CompanyKnowledgeStatusGateway,
  type CompanyKnowledgeStatusPayload,
} from './company-knowledge-status.gateway';

const versionMetadataSelect = {
  id: true,
  versionNumber: true,
  originalName: true,
  contentType: true,
  byteSize: true,
  sha256: true,
  status: true,
  processingError: true,
  processingStartedAt: true,
  searchIndexStatus: true,
  searchIndexError: true,
  searchIndexedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CompanyKnowledgeDocumentVersionSelect;

const documentMetadataSelect = {
  id: true,
  title: true,
  audience: true,
  createdAt: true,
  updatedAt: true,
  versions: {
    select: versionMetadataSelect,
    orderBy: { versionNumber: 'desc' },
  },
} satisfies Prisma.CompanyKnowledgeDocumentSelect;

/** Newest versions listed with each document, for its version history. */
const LISTED_VERSIONS = 10;

const MANUAL_EDIT_NORMALIZATION_VERSION = 'manual-edit-v1';

type UploadActor = { id: number };
type ResolutionActor = { id: number; role: UserRole; sessionVersion?: number };
const RESOLVED_DOCLING_SUBMISSION_ERROR =
  'Docling submission was resolved. Explicitly retry to process this document.';

async function documentTitle(db: Prisma.TransactionClient, documentId: number) {
  const document = await db.companyKnowledgeDocument.findUnique({
    where: { id: documentId },
    select: { title: true },
  });
  return document?.title ?? `Document ${documentId}`;
}

@Injectable()
export class CompanyKnowledgeService {
  private readonly logger = new Logger(CompanyKnowledgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: CompanyKnowledgeStorage,
    private readonly statusGateway: CompanyKnowledgeStatusGateway,
    private readonly embeddings: CompanyKnowledgeEmbeddingProvider,
  ) {}

  async list(query: PageQuery) {
    const window = pageWindow(query);
    const where: Prisma.CompanyKnowledgeDocumentWhereInput = {
      ...(window.search
        ? {
            title: {
              contains: window.search,
              mode: 'insensitive',
            },
          }
        : {}),
    };
    const [total, rows, queue] = await this.prisma.$transaction([
      this.prisma.companyKnowledgeDocument.count({ where }),
      this.prisma.companyKnowledgeDocument.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: window.skip,
        take: window.take,
        select: {
          id: true,
          title: true,
          audience: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { versions: true } },
          versions: {
            take: LISTED_VERSIONS,
            orderBy: { versionNumber: 'desc' },
            select: versionMetadataSelect,
          },
        },
      }),
      this.prisma.companyKnowledgeDocumentVersion.findMany({
        where: { status: { in: ['UPLOADED', 'PROCESSING'] } },
        select: { id: true, status: true, createdAt: true, updatedAt: true },
      }),
    ]);
    // The published version always comes with its document, also when newer
    // versions (one rejected, say) push it past the listed ones: the list
    // must show what search uses (QA M5).
    const missing = rows
      .filter(
        (row) =>
          row._count.versions > row.versions.length &&
          !row.versions.some(({ status }) => status === 'PUBLISHED'),
      )
      .map(({ id }) => id);
    if (missing.length) {
      const published =
        await this.prisma.companyKnowledgeDocumentVersion.findMany({
          where: { documentId: { in: missing }, status: 'PUBLISHED' },
          select: { ...versionMetadataSelect, documentId: true },
        });
      for (const { documentId, ...version } of published)
        rows.find(({ id }) => id === documentId)?.versions.push(version);
    }
    return {
      ...paged(rows, total, window),
      queue,
      aiSearchSetUp: this.embeddings.enabled,
    };
  }

  async details(id: number) {
    const document = await this.prisma.companyKnowledgeDocument.findUnique({
      where: { id },
      select: documentMetadataSelect,
    });
    if (!document) throw new NotFoundException('Company document not found');
    return document;
  }

  async uploadNew(
    file: CompanyKnowledgeUpload,
    actor: UploadActor,
    audience: CompanyKnowledgeAudience = CompanyKnowledgeAudience.SUPPORT,
  ) {
    await this.assertNotDuplicate(this.prisma, file.sha256);
    const storageKey = randomUUID();
    const document = await this.persistWithCleanup(
      storageKey,
      file.path,
      (markCommitUncertain) =>
        this.prisma.$transaction(async (db) => {
          await this.lockFileContent(db, file.sha256);
          await this.assertNotDuplicate(db, file.sha256);
          const document = await db.companyKnowledgeDocument.create({
            data: {
              title: file.originalName,
              audience,
              versions: {
                create: {
                  versionNumber: 1,
                  uploadedById: actor.id,
                  originalName: file.originalName,
                  contentType: file.contentType,
                  byteSize: file.byteSize,
                  sha256: file.sha256,
                  storageKey,
                },
              },
            },
            select: documentMetadataSelect,
          });
          await recordAudit(db, {
            action: 'knowledge.uploaded',
            entityType: 'KnowledgeDocument',
            entityId: document.id,
            entityLabel: document.title,
            after: { audience },
          });
          markCommitUncertain();
          return document;
        }),
      () =>
        this.prisma.companyKnowledgeDocument.findFirst({
          where: { versions: { some: { storageKey } } },
          select: documentMetadataSelect,
        }),
    );
    const version = document.versions[0];
    if (version) await this.emitStatus(document.id, version);
    return document;
  }

  async setAudience(
    documentId: number,
    audience: CompanyKnowledgeAudience,
    actor: ResolutionActor,
  ) {
    return this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actor);
      const [document] = await db.$queryRaw<
        Array<{ title: string; audience: CompanyKnowledgeAudience }>
      >`
        SELECT "title", "audience"
        FROM "CompanyKnowledgeDocument"
        WHERE "id" = ${documentId}
        FOR UPDATE
      `;
      if (!document) throw new NotFoundException('Company document not found');
      if (document.audience === audience) return { documentId, audience };
      await db.companyKnowledgeDocument.update({
        where: { id: documentId },
        data: { audience },
      });
      await recordAudit(db, {
        action: 'knowledge.audience_changed',
        entityType: 'KnowledgeDocument',
        entityId: documentId,
        entityLabel: document.title,
        before: { audience: document.audience },
        after: { audience },
      });
      return { documentId, audience };
    });
  }

  async uploadVersion(
    documentId: number,
    file: CompanyKnowledgeUpload,
    actor: UploadActor,
  ) {
    const exists = await this.prisma.companyKnowledgeDocument.findUnique({
      where: { id: documentId },
      select: { id: true },
    });
    if (!exists) throw new NotFoundException('Company document not found');
    await this.assertNotDuplicate(this.prisma, file.sha256, documentId);

    const storageKey = randomUUID();
    const version = await this.persistWithCleanup(
      storageKey,
      file.path,
      (markCommitUncertain) =>
        this.prisma.$transaction(async (db) => {
          const locked = await db.$queryRaw<Array<{ id: number }>>`
            SELECT "id"
            FROM "CompanyKnowledgeDocument"
            WHERE "id" = ${documentId}
            FOR UPDATE
          `;
          if (locked.length === 0)
            throw new NotFoundException('Company document not found');
          await this.lockFileContent(db, file.sha256);
          await this.assertNotDuplicate(db, file.sha256, documentId);

          const latest = await db.companyKnowledgeDocumentVersion.aggregate({
            where: { documentId },
            _max: { versionNumber: true },
          });
          const version = await db.companyKnowledgeDocumentVersion.create({
            data: {
              documentId,
              versionNumber: (latest._max.versionNumber ?? 0) + 1,
              uploadedById: actor.id,
              originalName: file.originalName,
              contentType: file.contentType,
              byteSize: file.byteSize,
              sha256: file.sha256,
              storageKey,
            },
            select: versionMetadataSelect,
          });
          await db.companyKnowledgeDocument.update({
            where: { id: documentId },
            data: { updatedAt: new Date() },
          });
          markCommitUncertain();
          return version;
        }),
      () =>
        this.prisma.companyKnowledgeDocumentVersion.findUnique({
          where: { storageKey },
          select: versionMetadataSelect,
        }),
    );
    await this.emitStatus(documentId, version);
    return version;
  }

  async downloadMetadata(versionId: number) {
    const version =
      await this.prisma.companyKnowledgeDocumentVersion.findUnique({
        where: { id: versionId },
        select: {
          storageKey: true,
          originalName: true,
          contentType: true,
          byteSize: true,
        },
      });
    if (!version)
      throw new NotFoundException('Company document version not found');
    return version;
  }

  async retry(versionId: number) {
    const version = await this.prisma.$transaction(async (db) => {
      const locked = await db.$queryRaw<Array<{ id: number }>>`
        SELECT "id"
        FROM "CompanyKnowledgeDocumentVersion"
        WHERE "id" = ${versionId}
          AND "status" = 'FAILED'
        FOR UPDATE
      `;
      if (locked.length === 0) return null;

      const latestAttempt = await db.companyKnowledgeDoclingAttempt.findFirst({
        where: { versionId },
        orderBy: { attemptNumber: 'desc' },
        select: { state: true },
      });
      if (
        latestAttempt?.state === 'SUBMISSION_UNKNOWN' ||
        latestAttempt?.state === 'SUBMITTING'
      )
        throw new ConflictException(
          'Resolve the unknown Docling submission before retrying',
        );

      if (latestAttempt?.state === 'COMPLETED')
        throw new ConflictException(
          'The latest Docling attempt cannot be retried from this state',
        );

      const updated = await db.companyKnowledgeDocumentVersion.updateMany({
        where: { id: versionId, status: 'FAILED' },
        data: {
          status: 'UPLOADED',
          processingError: null,
          processingStartedAt: null,
        },
      });
      if (updated.count === 0) return null;
      return db.companyKnowledgeDocumentVersion.findUnique({
        where: { id: versionId },
        select: {
          id: true,
          documentId: true,
          status: true,
          processingStartedAt: true,
          updatedAt: true,
        },
      });
    });
    if (!version)
      throw new ConflictException(
        'Only failed company document versions can be retried',
      );
    await this.emitStatus(version.documentId, version);
    return { versionId, status: 'UPLOADED' as const };
  }

  async resolveUnknownDoclingAttempt(
    versionId: number,
    attemptId: number,
    reason: string,
    actor: ResolutionActor,
  ) {
    if (actor.role !== UserRole.SUPER_ADMIN)
      throw new ForbiddenException('Only the super admin can do this');
    const resolutionReason = typeof reason === 'string' ? reason.trim() : '';
    if (!resolutionReason || resolutionReason.length > 1000)
      throw new BadRequestException('A resolution reason is required');

    const resolved = await this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actor);
      const updated = await db.companyKnowledgeDoclingAttempt.updateMany({
        where: {
          id: attemptId,
          versionId,
          state: 'SUBMISSION_UNKNOWN',
          doclingTaskId: null,
          resolvedAt: null,
          resolvedById: null,
        },
        data: {
          state: 'ABANDONED',
          resolvedAt: new Date(),
          resolvedById: actor.id,
          resolutionReason,
        },
      });
      if (updated.count !== 1)
        throw new ConflictException(
          'Only unresolved Docling submissions can be resolved',
        );
      const versionUpdated =
        await db.companyKnowledgeDocumentVersion.updateMany({
          where: { id: versionId, status: 'FAILED' },
          data: { processingError: RESOLVED_DOCLING_SUBMISSION_ERROR },
        });
      if (versionUpdated.count !== 1)
        throw new ConflictException(
          'The failed document version is no longer available for resolution',
        );
      const version = await db.companyKnowledgeDocumentVersion.findUnique({
        where: { id: versionId },
        select: {
          id: true,
          documentId: true,
          status: true,
          processingStartedAt: true,
          updatedAt: true,
        },
      });
      if (!version)
        throw new ConflictException(
          'The failed document version is no longer available for resolution',
        );
      return {
        attemptId,
        state: 'ABANDONED' as const,
        version,
      };
    });
    await this.statusGateway.emitStatus({
      documentId: resolved.version.documentId,
      versionId,
      status: resolved.version.status,
      stage: null,
      processingStartedAt: resolved.version.processingStartedAt,
      updatedAt: resolved.version.updatedAt,
    });
    return {
      versionId,
      attemptId: resolved.attemptId,
      state: resolved.state,
    };
  }

  async extractedText(versionId: number) {
    const view = await this.latestRevisionView(this.prisma, versionId);
    if (!view)
      throw new NotFoundException('Extracted company document text not found');
    return view;
  }

  async saveRevision(
    versionId: number,
    input: { baseRevisionId: number; text: string },
    actor: ResolutionActor,
  ) {
    return this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actor);
      await this.lockReviewableVersion(db, versionId);
      const base = await db.companyKnowledgeExtractionRevision.findFirst({
        where: { versionId },
        orderBy: { revisionNumber: 'desc' },
        select: {
          id: true,
          revisionNumber: true,
          text: true,
          sourceSha256: true,
          extractorVersion: true,
          projectionVersion: true,
          figures: { orderBy: { ordinal: 'asc' } },
        },
      });
      if (!base)
        throw new NotFoundException(
          'Extracted company document text not found',
        );
      if (base.id !== input.baseRevisionId)
        throw new ConflictException(
          'This document was changed since you opened it. Reload to see the latest revision.',
        );
      if (input.text === base.text)
        return (await this.latestRevisionView(db, versionId))!;

      let blocks: CompanyKnowledgeFigureBlock[];
      try {
        blocks = parseCompanyKnowledgeFigureBlocks(input.text);
        assertSameCompanyKnowledgeFigures(
          blocks,
          base.figures.map((figure) => figure.figureKey),
        );
      } catch (error) {
        if (error instanceof CompanyKnowledgeMarkdownMarkerError)
          throw new BadRequestException(error.issues);
        throw error;
      }
      if (input.text.trim().length === 0)
        throw new BadRequestException('The document text cannot be empty.');

      const revision = await db.companyKnowledgeExtractionRevision.create({
        data: {
          versionId,
          revisionNumber: base.revisionNumber + 1,
          parentRevisionId: base.id,
          createdById: actor.id,
          text: input.text,
          sourceSha256: base.sourceSha256,
          extractorVersion: base.extractorVersion,
          normalizationVersion: MANUAL_EDIT_NORMALIZATION_VERSION,
          projectionVersion: base.projectionVersion,
          provenanceStatus: 'UNAVAILABLE',
        },
        select: { id: true },
      });

      const descriptions = new Map(
        blocks.map((block) => [block.figureKey, block.description]),
      );
      if (base.figures.length > 0) {
        const reviewedAt = new Date();
        await db.companyKnowledgeFigure.createMany({
          data: base.figures.map((figure) => {
            const description = descriptions.get(figure.figureKey) ?? null;
            const edited = description !== figure.description;
            return {
              revisionId: revision.id,
              figureKey: figure.figureKey,
              ordinal: figure.ordinal,
              sourceItemRef: figure.sourceItemRef,
              pageNumber: figure.pageNumber,
              boundingBox: figure.boundingBox ?? Prisma.DbNull,
              caption: figure.caption,
              classification: figure.classification,
              generatedDescription: figure.generatedDescription,
              description,
              reviewedAt: edited ? reviewedAt : figure.reviewedAt,
              reviewedById: edited ? actor.id : figure.reviewedById,
            };
          }),
        });
      }
      return (await this.latestRevisionView(db, versionId))!;
    });
  }

  async setFigureReviewed(
    versionId: number,
    revisionId: number,
    figureKey: string,
    reviewed: boolean,
    actor: ResolutionActor,
  ) {
    return this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actor);
      await this.lockReviewableVersion(db, versionId);
      const latest = await db.companyKnowledgeExtractionRevision.findFirst({
        where: { versionId },
        orderBy: { revisionNumber: 'desc' },
        select: { id: true },
      });
      if (!latest || latest.id !== revisionId)
        throw new ConflictException(
          'This document was changed since you opened it. Reload to see the latest revision.',
        );
      const updated = await db.companyKnowledgeFigure.updateMany({
        where: { revisionId, figureKey },
        data: reviewed
          ? { reviewedAt: new Date(), reviewedById: actor.id }
          : { reviewedAt: null, reviewedById: null },
      });
      if (updated.count === 0)
        throw new NotFoundException('Figure not found in this revision');
      return (await this.latestRevisionView(db, versionId))!;
    });
  }

  private async lockReviewableVersion(
    db: Prisma.TransactionClient,
    versionId: number,
    action = 'edited',
  ) {
    const rows = await db.$queryRaw<
      Array<{
        status: CompanyKnowledgeVersionStatus;
        documentId: number;
        versionNumber: number;
      }>
    >`
      SELECT "status", "documentId", "versionNumber"
      FROM "CompanyKnowledgeDocumentVersion"
      WHERE "id" = ${versionId}
      FOR UPDATE
    `;
    if (rows.length === 0)
      throw new NotFoundException('Company document version not found');
    if (rows[0].status !== 'READY_FOR_REVIEW')
      throw new ConflictException(
        `Only document versions awaiting review can be ${action}.`,
      );
    return rows[0];
  }

  async publish(versionId: number, revisionId: number, actor: ResolutionActor) {
    if (!this.embeddings.enabled)
      throw new ConflictException(
        'AI search is not set up on the server, so this document can’t go live. Set it up first, then approve.',
      );
    const result = await this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actor);
      const version = await this.lockReviewableVersion(
        db,
        versionId,
        'published',
      );
      const latest = await db.companyKnowledgeExtractionRevision.findFirst({
        where: { versionId },
        orderBy: { revisionNumber: 'desc' },
        select: {
          id: true,
          text: true,
          figures: { select: { figureKey: true, reviewedAt: true } },
        },
      });
      if (!latest || latest.id !== revisionId)
        throw new ConflictException(
          'This document was changed since you opened it. Reload to see the latest revision.',
        );
      const unreviewed = latest.figures.filter((figure) => !figure.reviewedAt);
      if (unreviewed.length > 0)
        throw new BadRequestException(
          unreviewed.length === 1
            ? 'Review the remaining figure before publishing.'
            : `Review the remaining ${unreviewed.length} figures before publishing.`,
        );

      const chunks = chunkCompanyKnowledgeMarkdown(
        latest.text,
        DEFAULT_COMPANY_KNOWLEDGE_CHUNKER_CONFIG,
      );
      if (chunks.length === 0)
        throw new BadRequestException('The document has no text to publish.');

      const replaced = await db.companyKnowledgeDocumentVersion.findMany({
        where: {
          documentId: version.documentId,
          status: 'PUBLISHED',
          id: { not: versionId },
        },
        select: { id: true, approvedExtractionRevisionId: true },
      });
      for (const previous of replaced) {
        await db.companyKnowledgeDocumentVersion.update({
          where: { id: previous.id },
          data: { status: 'DEACTIVATED' },
        });
        await db.companyKnowledgePublicationEvent.create({
          data: {
            versionId: previous.id,
            revisionId: previous.approvedExtractionRevisionId!,
            actorId: actor.id,
            action: 'DEACTIVATE',
            evidence: `Replaced by version ${version.versionNumber}.`,
          },
        });
      }

      await db.companyKnowledgeDocumentVersion.update({
        where: { id: versionId },
        data: {
          status: 'PUBLISHED',
          approvedExtractionRevisionId: latest.id,
          approvedById: actor.id,
          approvedAt: new Date(),
          searchIndexStatus: 'PENDING',
          searchIndexError: null,
          searchIndexedAt: null,
          searchIndexAttempts: 0,
          searchIndexNextAttemptAt: null,
        },
      });
      await db.companyKnowledgePublicationEvent.create({
        data: {
          versionId,
          revisionId: latest.id,
          actorId: actor.id,
          action: 'PUBLISH',
        },
      });

      const chunkCount = await this.ensureChunks(db, latest.id, chunks);
      await recordAudit(db, {
        action: 'knowledge.published',
        entityType: 'KnowledgeDocument',
        entityId: version.documentId,
        entityLabel: await documentTitle(db, version.documentId),
        before: { status: 'READY_FOR_REVIEW' },
        after: { status: 'PUBLISHED' },
        details: {
          version: version.versionNumber,
          ...(replaced.length ? { replacedVersions: replaced.length } : {}),
        },
      });
      return {
        documentId: version.documentId,
        revisionId: latest.id,
        chunkCount,
        replacedVersionIds: replaced.map((previous) => previous.id),
      };
    });

    for (const id of [versionId, ...result.replacedVersionIds])
      await this.emitVersionStatus(id);
    return {
      versionId,
      status: 'PUBLISHED' as const,
      approvedRevisionId: result.revisionId,
      chunkCount: result.chunkCount,
      deactivatedVersionIds: result.replacedVersionIds,
    };
  }

  async retrySearchIndex(versionId: number) {
    const updated =
      await this.prisma.companyKnowledgeDocumentVersion.updateMany({
        where: {
          id: versionId,
          status: 'PUBLISHED',
          searchIndexStatus: 'FAILED',
        },
        data: {
          searchIndexStatus: 'PENDING',
          searchIndexError: null,
          searchIndexAttempts: 0,
          searchIndexNextAttemptAt: null,
        },
      });
    if (updated.count === 0)
      throw new ConflictException(
        'Only approved documents whose search setup failed can be retried.',
      );
    await this.emitVersionStatus(versionId);
    return { versionId, searchIndexStatus: 'PENDING' as const };
  }

  async reject(versionId: number, reason: string, actor: ResolutionActor) {
    await this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actor);
      const version = await this.lockReviewableVersion(
        db,
        versionId,
        'rejected',
      );
      const latest = await db.companyKnowledgeExtractionRevision.findFirst({
        where: { versionId },
        orderBy: { revisionNumber: 'desc' },
        select: { id: true },
      });
      if (!latest)
        throw new NotFoundException(
          'Extracted company document text not found',
        );
      await db.companyKnowledgeDocumentVersion.update({
        where: { id: versionId },
        data: { status: 'REJECTED' },
      });
      await db.companyKnowledgePublicationEvent.create({
        data: {
          versionId,
          revisionId: latest.id,
          actorId: actor.id,
          action: 'REJECT',
          evidence: reason,
        },
      });
      await recordAudit(db, {
        action: 'knowledge.rejected',
        entityType: 'KnowledgeDocument',
        entityId: version.documentId,
        entityLabel: await documentTitle(db, version.documentId),
        before: { status: 'READY_FOR_REVIEW' },
        after: { status: 'REJECTED' },
        details: { version: version.versionNumber, reason },
      });
    });
    await this.emitVersionStatus(versionId);
    return { versionId, status: 'REJECTED' as const };
  }

  private async ensureChunks(
    db: Prisma.TransactionClient,
    revisionId: number,
    chunks: CompanyKnowledgeChunkDraft[],
  ) {
    const configurationHash = companyKnowledgeChunkerConfigHash(
      DEFAULT_COMPANY_KNOWLEDGE_CHUNKER_CONFIG,
    );
    const existing = await db.companyKnowledgeChunkingRun.findUnique({
      where: {
        revisionId_algorithm_algorithmVersion_configurationHash: {
          revisionId,
          algorithm: COMPANY_KNOWLEDGE_CHUNKER_ALGORITHM,
          algorithmVersion: COMPANY_KNOWLEDGE_CHUNKER_VERSION,
          configurationHash,
        },
      },
      select: { _count: { select: { chunks: true } } },
    });
    if (existing) return existing._count.chunks;

    const run = await db.companyKnowledgeChunkingRun.create({
      data: {
        revisionId,
        algorithm: COMPANY_KNOWLEDGE_CHUNKER_ALGORITHM,
        algorithmVersion: COMPANY_KNOWLEDGE_CHUNKER_VERSION,
        configurationHash,
      },
      select: { id: true },
    });
    await db.companyKnowledgeChunk.createMany({
      data: chunks.map((chunk) => ({
        runId: run.id,
        revisionId,
        ordinal: chunk.ordinal,
        startUtf16: chunk.startUtf16,
        endUtf16: chunk.endUtf16,
        sectionPath: chunk.sectionPath,
        text: chunk.text,
        pageStart: chunk.pageStart,
        pageEnd: chunk.pageEnd,
        figureKeys: chunk.figureKeys,
      })),
    });
    return chunks.length;
  }

  private async emitVersionStatus(versionId: number) {
    const version =
      await this.prisma.companyKnowledgeDocumentVersion.findUnique({
        where: { id: versionId },
        select: {
          id: true,
          documentId: true,
          status: true,
          processingStartedAt: true,
          updatedAt: true,
        },
      });
    if (version) await this.emitStatus(version.documentId, version);
  }

  private async latestRevisionView(
    db: Prisma.TransactionClient | PrismaService,
    versionId: number,
  ) {
    const revision = await db.companyKnowledgeExtractionRevision.findFirst({
      where: { versionId },
      orderBy: { revisionNumber: 'desc' },
      select: {
        id: true,
        revisionNumber: true,
        parentRevisionId: true,
        text: true,
        provenanceStatus: true,
        createdAt: true,
        createdBy: { select: { id: true, displayName: true } },
        version: {
          select: {
            id: true,
            documentId: true,
            versionNumber: true,
            originalName: true,
            contentType: true,
            status: true,
            document: { select: { title: true } },
            approvedExtractionRevisionId: true,
            approvedAt: true,
            approvedBy: { select: { id: true, displayName: true } },
            searchIndexStatus: true,
            searchIndexError: true,
            searchIndexedAt: true,
          },
        },
        figures: {
          orderBy: { ordinal: 'asc' },
          select: {
            figureKey: true,
            ordinal: true,
            pageNumber: true,
            boundingBox: true,
            caption: true,
            classification: true,
            generatedDescription: true,
            description: true,
            reviewedAt: true,
            reviewedBy: { select: { id: true, displayName: true } },
          },
        },
      },
    });
    if (!revision) return null;
    const { version, ...rest } = revision;
    const [chunkCount, rejection] = await Promise.all([
      version.approvedExtractionRevisionId === null
        ? Promise.resolve(0)
        : db.companyKnowledgeChunk.count({
            where: { revisionId: version.approvedExtractionRevisionId },
          }),
      version.status === 'REJECTED'
        ? db.companyKnowledgePublicationEvent.findFirst({
            where: { versionId: version.id, action: 'REJECT' },
            orderBy: { id: 'desc' },
            select: {
              evidence: true,
              createdAt: true,
              actor: { select: { id: true, displayName: true } },
            },
          })
        : Promise.resolve(null),
    ]);
    return {
      revisionId: rest.id,
      revisionNumber: rest.revisionNumber,
      parentRevisionId: rest.parentRevisionId,
      text: rest.text,
      provenanceStatus: rest.provenanceStatus,
      createdAt: rest.createdAt,
      createdBy: rest.createdBy,
      version: {
        id: version.id,
        documentId: version.documentId,
        documentTitle: version.document.title,
        versionNumber: version.versionNumber,
        originalName: version.originalName,
        contentType: version.contentType,
        status: version.status,
      },
      publication: {
        approvedRevisionId: version.approvedExtractionRevisionId,
        approvedAt: version.approvedAt,
        approvedBy: version.approvedBy,
        chunkCount,
        searchIndexStatus: version.searchIndexStatus,
        searchIndexError: version.searchIndexError,
        searchIndexedAt: version.searchIndexedAt,
        rejection: rejection
          ? {
              reason: rejection.evidence,
              rejectedAt: rejection.createdAt,
              rejectedBy: rejection.actor,
            }
          : null,
      },
      figures: rest.figures,
      aiSearchSetUp: this.embeddings.enabled,
    };
  }

  private emitStatus(
    documentId: number,
    version: {
      id: number;
      status: CompanyKnowledgeVersionStatus;
      processingStartedAt: Date | null;
      updatedAt: Date;
    },
  ) {
    const payload: CompanyKnowledgeStatusPayload = {
      documentId,
      versionId: version.id,
      status: version.status,
      stage:
        version.status === 'PROCESSING' ? 'Extracting document text' : null,
      processingStartedAt: version.processingStartedAt,
      updatedAt: version.updatedAt,
    };
    return this.statusGateway.emitStatus(payload);
  }

  private async assertNotDuplicate(
    db: Prisma.TransactionClient | PrismaService,
    sha256: string,
    documentId?: number,
  ) {
    const existing = await db.companyKnowledgeDocumentVersion.findFirst({
      where: { sha256, status: { not: 'REJECTED' } },
      orderBy: { id: 'asc' },
      select: {
        documentId: true,
        versionNumber: true,
        document: { select: { title: true } },
      },
    });
    if (!existing) return;
    throw new ConflictException(
      existing.documentId === documentId
        ? `This file is identical to version ${existing.versionNumber} of this document.`
        : `This file was already uploaded as "${existing.document.title}" (version ${existing.versionNumber}).`,
    );
  }

  private async lockFileContent(db: Prisma.TransactionClient, sha256: string) {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${sha256}, 0))`;
  }

  private async persistWithCleanup<T>(
    storageKey: string,
    sourcePath: string,
    persist: (markCommitUncertain: () => void) => Promise<T>,
    reconcile: () => Promise<T | null>,
  ) {
    let commitMayHaveCompleted = false;
    try {
      await this.storage.put(storageKey, sourcePath);
    } catch (error) {
      try {
        await this.storage.remove(storageKey);
      } catch (cleanupError) {
        this.logger.error(
          'Company document orphan cleanup failed; storage maintenance required',
          cleanupError,
        );
      }
      throw error;
    }

    try {
      return await persist(() => {
        commitMayHaveCompleted = true;
      });
    } catch (error) {
      if (!commitMayHaveCompleted) {
        await this.cleanupFailedPersistence(storageKey);
        throw error;
      }

      try {
        const persisted = await reconcile();
        if (persisted) {
          this.logger.warn(
            'Database commit returned an error after the company document record was found',
          );
          return persisted;
        }
        await this.storage.remove(storageKey);
      } catch (reconciliationError) {
        this.logger.error(
          'Company document commit outcome is uncertain; retained storage object for reconciliation',
          reconciliationError,
        );
      }
      throw error;
    }
  }

  private async cleanupFailedPersistence(storageKey: string) {
    try {
      await this.storage.remove(storageKey);
    } catch (cleanupError) {
      this.logger.error(
        'Company document orphan cleanup failed; storage maintenance required',
        cleanupError,
      );
    }
  }
}
