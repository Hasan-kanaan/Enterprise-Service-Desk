import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CompanyKnowledgeService } from './company-knowledge.service';
import { CompanyKnowledgeStorage } from './company-knowledge.storage';

const actor = { id: 5, role: UserRole.SUPER_ADMIN, sessionVersion: 0 };

const block = (key: string, body: string) =>
  `<!-- figure:${key} page=2 -->\n**Figure ${key.slice(4)}** (page 2)\n\nDescription: ${body}\n<!-- /figure -->`;

const baseText = `Intro\n\n${block('fig-1', 'Generated one.')}\n\n${block('fig-2', 'Generated two.')}`;

function storedFigure(key: string, description: string, reviewed = false) {
  return {
    id: Number(key.slice(4)),
    revisionId: 71,
    figureKey: key,
    ordinal: Number(key.slice(4)),
    sourceItemRef: `#/pictures/${key.slice(4)}`,
    pageNumber: 2,
    boundingBox: { l: 1, t: 2, r: 3, b: 4, coordOrigin: 'BOTTOMLEFT' },
    caption: null,
    classification: 'bar_chart',
    generatedDescription: description,
    description,
    reviewedAt: reviewed ? new Date('2026-01-01T00:00:00.000Z') : null,
    reviewedById: reviewed ? 9 : null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

function makeService(
  options: {
    status?: string;
    latestId?: number;
    figures?: ReturnType<typeof storedFigure>[];
    figureUpdates?: number;
  } = {},
) {
  const figures = options.figures ?? [
    storedFigure('fig-1', 'Generated one.'),
    storedFigure('fig-2', 'Generated two.', true),
  ];
  const queryRaw = jest.fn((template: TemplateStringsArray) => {
    const sql = template.join(' ');
    if (sql.includes('"User"')) return Promise.resolve([{ id: actor.id }]);
    return Promise.resolve([{ status: options.status ?? 'READY_FOR_REVIEW' }]);
  });
  const findFirst = jest.fn((args: { select: Record<string, unknown> }) => {
    if ('version' in args.select)
      return Promise.resolve({
        id: 72,
        revisionNumber: 2,
        parentRevisionId: 71,
        text: 'saved',
        provenanceStatus: 'UNAVAILABLE',
        createdAt: new Date(),
        createdBy: { id: actor.id, displayName: 'Admin' },
        version: {
          id: 12,
          documentId: 3,
          versionNumber: 1,
          originalName: 'policy.pdf',
          contentType: 'application/pdf',
          status: 'READY_FOR_REVIEW',
          document: { title: 'Policy' },
          approvedExtractionRevisionId: null,
          approvedAt: null,
          approvedBy: null,
        },
        figures: [],
      });
    if ('sourceSha256' in args.select)
      return Promise.resolve({
        id: options.latestId ?? 71,
        revisionNumber: 1,
        text: baseText,
        sourceSha256: 'a'.repeat(64),
        extractorVersion: 'company-knowledge-docling-task-port-v1',
        projectionVersion: 'docling-markdown-writer-v1',
        figures,
      });
    return Promise.resolve({ id: options.latestId ?? 71 });
  });
  const createRevision = jest.fn().mockResolvedValue({ id: 72 });
  const createFigures = jest.fn().mockResolvedValue({ count: figures.length });
  const updateFigures = jest
    .fn()
    .mockResolvedValue({ count: options.figureUpdates ?? 1 });
  const tx = {
    $queryRaw: queryRaw,
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: actor.id,
        role: UserRole.SUPER_ADMIN,
        status: 'ACTIVE',
        activatedAt: new Date(),
        sessionVersion: 0,
      }),
    },
    companyKnowledgeExtractionRevision: {
      findFirst,
      create: createRevision,
    },
    companyKnowledgeFigure: {
      createMany: createFigures,
      updateMany: updateFigures,
    },
  };
  const service = new CompanyKnowledgeService(
    {
      $transaction: (callback: (db: typeof tx) => Promise<unknown>) =>
        callback(tx),
    } as unknown as PrismaService,
    {} as CompanyKnowledgeStorage,
    { emitStatus: jest.fn() } as never,
    { enabled: true } as never,
  );
  return { service, createRevision, createFigures, updateFigures };
}

describe('CompanyKnowledgeService review editing', () => {
  it('saves an edit as a child revision and carries figures with edited descriptions', async () => {
    const { service, createRevision, createFigures } = makeService();
    const edited = baseText.replace('Generated one.', 'Reviewer fixed one.');

    await expect(
      service.saveRevision(12, { baseRevisionId: 71, text: edited }, actor),
    ).resolves.toMatchObject({ revisionId: 72, revisionNumber: 2 });

    expect(createRevision).toHaveBeenCalledWith({
      data: {
        versionId: 12,
        revisionNumber: 2,
        parentRevisionId: 71,
        createdById: actor.id,
        text: edited,
        sourceSha256: 'a'.repeat(64),
        extractorVersion: 'company-knowledge-docling-task-port-v1',
        normalizationVersion: 'manual-edit-v1',
        projectionVersion: 'docling-markdown-writer-v1',
        provenanceStatus: 'UNAVAILABLE',
      },
      select: { id: true },
    });
    const rows = (
      createFigures.mock.calls[0] as [{ data: Array<Record<string, unknown>> }]
    )[0].data;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      revisionId: 72,
      figureKey: 'fig-1',
      generatedDescription: 'Generated one.',
      description: 'Reviewer fixed one.',
      reviewedById: actor.id,
    });
    expect(rows[0].reviewedAt).toBeInstanceOf(Date);
    expect(rows[1]).toMatchObject({
      figureKey: 'fig-2',
      description: 'Generated two.',
      reviewedById: 9,
      reviewedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  });

  it('does not create a revision when the text is unchanged', async () => {
    const { service, createRevision } = makeService();

    await service.saveRevision(
      12,
      { baseRevisionId: 71, text: baseText },
      actor,
    );

    expect(createRevision).not.toHaveBeenCalled();
  });

  it('rejects an edit based on an older revision', async () => {
    const { service, createRevision } = makeService({ latestId: 80 });

    await expect(
      service.saveRevision(12, { baseRevisionId: 71, text: 'x' }, actor),
    ).rejects.toThrow(ConflictException);
    expect(createRevision).not.toHaveBeenCalled();
  });

  it('rejects an edit that removed a figure marker', async () => {
    const { service, createRevision } = makeService();
    const broken = baseText.replace('<!-- figure:fig-2 page=2 -->', '');

    const error = await service
      .saveRevision(12, { baseRevisionId: 71, text: broken }, actor)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(
      JSON.stringify((error as BadRequestException).getResponse()),
    ).toContain('A closing figure marker has no opening marker.');
    expect(createRevision).not.toHaveBeenCalled();
  });

  it('rejects edits once the version is no longer awaiting review', async () => {
    const { service } = makeService({ status: 'PUBLISHED' });

    await expect(
      service.saveRevision(12, { baseRevisionId: 71, text: 'x' }, actor),
    ).rejects.toThrow('Only document versions awaiting review can be edited.');
  });

  it('marks a figure of the latest revision reviewed by the actor', async () => {
    const { service, updateFigures } = makeService();

    await service.setFigureReviewed(12, 71, 'fig-1', true, actor);

    expect(updateFigures).toHaveBeenCalledWith({
      where: { revisionId: 71, figureKey: 'fig-1' },
      data: { reviewedAt: expect.any(Date) as Date, reviewedById: actor.id },
    });
  });

  it('clears a figure review', async () => {
    const { service, updateFigures } = makeService();

    await service.setFigureReviewed(12, 71, 'fig-1', false, actor);

    expect(updateFigures).toHaveBeenCalledWith({
      where: { revisionId: 71, figureKey: 'fig-1' },
      data: { reviewedAt: null, reviewedById: null },
    });
  });

  it('refuses to review a figure of an older revision', async () => {
    const { service, updateFigures } = makeService({ latestId: 80 });

    await expect(
      service.setFigureReviewed(12, 71, 'fig-1', true, actor),
    ).rejects.toThrow(ConflictException);
    expect(updateFigures).not.toHaveBeenCalled();
  });

  it('reports an unknown figure as not found', async () => {
    const { service } = makeService({ figureUpdates: 0 });

    await expect(
      service.setFigureReviewed(12, 71, 'fig-9', true, actor),
    ).rejects.toThrow(NotFoundException);
  });
});
