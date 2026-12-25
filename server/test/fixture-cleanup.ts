import { PrismaService } from '../src/prisma/prisma.service';

/**
 * Removes what a test created around its users: their notifications and
 * tickets, then the given teams, the users, the tickets' categories and the
 * given regions. Suites share one test database, and leftovers (GLOBAL teams
 * especially, which every manager can route to) crowd bounded lists in later
 * runs.
 */
export async function removeFixtures(
  db: PrismaService,
  fixtures: {
    users: number[];
    teams?: number[];
    categories?: number[];
    regions?: number[];
    departments?: number[];
    /** Tickets no longer requested by these users (anonymized ones). */
    tickets?: number[];
  },
) {
  const users = fixtures.users;
  if (!users.length) return;
  const ticketWhere = {
    OR: [
      { requesterId: { in: users } },
      { id: { in: fixtures.tickets ?? [] } },
    ],
  };
  const tickets = await db.ticket.findMany({
    where: ticketWhere,
    select: { id: true, categoryId: true },
  });
  const categories = [
    ...new Set([
      ...(fixtures.categories ?? []),
      ...tickets.map((ticket) => ticket.categoryId),
    ]),
  ];
  await db.notification.deleteMany({
    where: {
      OR: [{ recipientUserId: { in: users } }, { actorUserId: { in: users } }],
    },
  });
  // These point at a ticket's work cycle with a restricting key, so they go
  // before the ticket (whose cycles then cascade).
  const owned = { ticketId: { in: tickets.map((ticket) => ticket.id) } };
  await db.attachment.deleteMany({ where: owned });
  await db.ticketMessage.deleteMany({ where: owned });
  await db.ticketInternalNote.deleteMany({ where: owned });
  await db.subtask.deleteMany({ where: owned });
  await db.ticketRating.deleteMany({ where: owned });
  await db.legalHold.deleteMany({
    where: {
      OR: [
        { ticketId: { in: tickets.map((ticket) => ticket.id) } },
        { userId: { in: users } },
        { placedById: { in: users } },
        { releasedById: { in: users } },
      ],
    },
  });
  await db.ticket.deleteMany({ where: ticketWhere });
  await db.dataExport.deleteMany({
    where: {
      OR: [{ requestedById: { in: users } }, { subjectUserId: { in: users } }],
    },
  });
  if (fixtures.teams?.length)
    await db.team.deleteMany({ where: { id: { in: fixtures.teams } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  if (categories.length) {
    // Form versions keep their category; their submissions went with the tickets.
    await db.categoryFormVersion.deleteMany({
      where: { categoryId: { in: categories } },
    });
    await db.ticketCategory.deleteMany({ where: { id: { in: categories } } });
  }
  if (fixtures.regions?.length)
    await db.region.deleteMany({ where: { id: { in: fixtures.regions } } });
  if (fixtures.departments?.length)
    await db.department.deleteMany({
      where: { id: { in: fixtures.departments } },
    });
}

/**
 * Deletes test documents with everything under them, append-only revisions
 * included. The app never deletes these (triggers refuse it, and the keys
 * between versions and revisions restrict and point at each other), so for
 * tests only, one transaction sets `session_replication_role = replica`,
 * which pauses triggers and foreign-key checks until it ends, and deletes
 * the rows of every Company Knowledge table explicitly. Needs a superuser,
 * as the local test database's role is.
 */
export async function removeKnowledgeDocuments(
  db: PrismaService,
  documentIds: number[],
) {
  if (!documentIds.length) return;
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    const versions = (
      await tx.$queryRaw<{ id: number }[]>`
        SELECT id FROM "CompanyKnowledgeDocumentVersion"
        WHERE "documentId" = ANY(${documentIds})`
    ).map((row) => row.id);
    const revisions = (
      await tx.$queryRaw<{ id: number }[]>`
        SELECT id FROM "CompanyKnowledgeExtractionRevision"
        WHERE "versionId" = ANY(${versions})`
    ).map((row) => row.id);
    for (const table of [
      'CompanyKnowledgeChunkEmbedding',
      'CompanyKnowledgeChunkSourceAssociation',
      'CompanyKnowledgeChunk',
      'CompanyKnowledgeChunkingRun',
      'CompanyKnowledgeRevisionSourceSpan',
      'CompanyKnowledgeFigure',
    ])
      await tx.$executeRawUnsafe(
        `DELETE FROM "${table}" WHERE "revisionId" = ANY($1)`,
        revisions,
      );
    await tx.$executeRaw`DELETE FROM "CompanyKnowledgePublicationEvent" WHERE "versionId" = ANY(${versions})`;
    await tx.$executeRaw`DELETE FROM "CompanyKnowledgeExtractionRevision" WHERE id = ANY(${revisions})`;
    await tx.$executeRaw`DELETE FROM "CompanyKnowledgeDoclingAttempt" WHERE "versionId" = ANY(${versions})`;
    await tx.$executeRaw`DELETE FROM "CompanyKnowledgeDocumentVersion" WHERE id = ANY(${versions})`;
    await tx.$executeRaw`DELETE FROM "CompanyKnowledgeDocument" WHERE id = ANY(${documentIds})`;
  });
}
