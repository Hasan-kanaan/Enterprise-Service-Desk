import { handBackArticles } from '../help/ticket-articles';
import { Prisma } from '../../generated/prisma/client';
import { operationalStatuses } from '../prisma/transactions';
import {
  anonymizeTicket,
  erasedEmail,
  FINISHED_STATUSES,
  formerUserName,
} from './anonymize';

type Db = Prisma.TransactionClient;

/** Still with support or the approvers: someone must take these over first. */
const OPEN_STATUSES = [...operationalStatuses, 'PENDING_APPROVAL'] as const;
const LIST_LIMIT = 20;

export type HandoverWork = {
  requestedTickets: number[];
  assignedTickets: number[];
  subtasks: number[];
  pendingApprovals: number[];
  openQuestions: number[];
  teamsManaged: string[];
  departmentsHeaded: string[];
  directReports: number;
};

/**
 * What a person still holds that others need: open requests and work,
 * approvals and questions waiting on them, teams nobody else manages,
 * departments they lead, and people who report to them. Erasure waits until all of it is handed
 * over: a person with active records is never purged.
 */
export async function handoverWork(db: Db, userId: number) {
  const ids = (rows: { id: number }[]) => rows.map((row) => row.id);
  const open = { status: { in: [...OPEN_STATUSES] } };
  const [
    requested,
    assigned,
    subtasks,
    approvals,
    questions,
    managedTeams,
    departments,
    reports,
  ] = await Promise.all([
    db.ticket.findMany({
      where: { requesterId: userId, ...open },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: LIST_LIMIT,
    }),
    db.ticket.findMany({
      where: { assignedAgentId: userId, ...open },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: LIST_LIMIT,
    }),
    db.subtask.findMany({
      where: {
        assignedAgentId: userId,
        status: { in: ['TODO', 'IN_PROGRESS'] },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: LIST_LIMIT,
    }),
    db.ticketApprover.findMany({
      where: {
        userId,
        decision: null,
        chainEnded: false,
        approval: { state: 'PENDING' },
      },
      select: { approval: { select: { ticketId: true } } },
      take: LIST_LIMIT,
    }),
    db.ticketApprovalQuestion.findMany({
      where: { askedById: userId, answeredAt: null, closedAt: null },
      select: { approval: { select: { ticketId: true } } },
      take: LIST_LIMIT,
    }),
    db.team.findMany({
      where: {
        archivedAt: null,
        managers: { some: { managerId: userId }, every: { managerId: userId } },
      },
      select: { name: true },
      take: LIST_LIMIT,
    }),
    db.department.findMany({
      where: { headUserId: userId },
      select: { name: true },
      take: LIST_LIMIT,
    }),
    db.userLineManager.count({ where: { managerId: userId } }),
  ]);
  const work: HandoverWork = {
    requestedTickets: ids(requested),
    assignedTickets: ids(assigned),
    subtasks: ids(subtasks),
    pendingApprovals: approvals.map((row) => row.approval.ticketId),
    openQuestions: questions.map((row) => row.approval.ticketId),
    teamsManaged: managedTeams.map((team) => team.name),
    departmentsHeaded: departments.map((department) => department.name),
    directReports: reports,
  };
  const blocked = Object.values(work).some((value) =>
    Array.isArray(value) ? value.length > 0 : value > 0,
  );
  return { blocked, work };
}

export async function personOnHold(db: Db, userId: number) {
  return Boolean(
    await db.legalHold.findFirst({
      where: { userId, releasedAt: null },
      select: { id: true },
    }),
  );
}

/**
 * Scrubs one person inside the caller's transaction. The account row stays
 * (messages, notes and history point at it) as "Former user #id"; personal
 * data and everything only they used is deleted; the tickets they raised are
 * anonymized now; audit rows lose their name, email and IP addresses.
 * The caller has checked holds and handover work. Returns the attachment
 * storage keys and export files to delete after commit.
 */
export async function eraseUser(
  db: Db,
  userId: number,
  placeholderId: number,
  now: Date,
) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, displayName: true, email: true, phoneNumber: true },
  });
  const name = formerUserName(userId);
  await db.user.update({
    where: { id: userId },
    data: {
      displayName: name,
      email: erasedEmail(userId),
      jobTitle: null,
      password: null,
      phoneNumber: null,
      phoneVerifiedAt: null,
      emailVerifiedAt: null,
      regionId: null,
      departmentId: null,
      mfaRequired: false,
      passwordChangeRequired: false,
      status: 'INACTIVE',
      deactivatedAt: now,
      erasedAt: now,
      sessionVersion: { increment: 1 },
    },
  });
  const mine = { userId };
  await db.refreshToken.deleteMany({ where: mine });
  await db.userSession.deleteMany({ where: mine });
  await db.mfaLoginChallenge.deleteMany({ where: mine });
  await db.mfaRecoveryCode.deleteMany({ where: mine });
  await db.mfaSetupCode.deleteMany({ where: mine });
  await db.userMfa.deleteMany({ where: mine });
  await db.accountActionToken.deleteMany({ where: mine });
  await db.accountInvitationEmail.deleteMany({ where: mine });
  await db.notification.deleteMany({ where: { recipientUserId: userId } });
  await db.notification.updateMany({
    where: { actorUserId: userId },
    data: { actorUserId: null },
  });
  await db.notification.updateMany({
    where: { subjectUserId: userId },
    data: { subjectUserId: null },
  });
  await db.notificationPreference.deleteMany({ where: mine });
  await db.userLineManager.deleteMany({ where: mine });
  await db.teamMember.deleteMany({ where: mine });
  await db.teamManager.deleteMany({ where: { managerId: userId } });
  await handBackArticles(db, userId);
  await db.userSpecialty.deleteMany({ where: mine });
  await db.ticketWatcher.deleteMany({ where: mine });
  await db.savedTicketView.deleteMany({ where: mine });
  await db.replyTemplate.deleteMany({ where: { ownerId: userId } });
  await db.helpArticleFeedback.deleteMany({ where: mine });
  await db.helpSolvedClick.deleteMany({ where: mine });
  await db.ticketKnowledgeSuggestionFeedback.deleteMany({ where: mine });
  await db.assistantConversation.deleteMany({ where: mine });
  await db.assistantTicketDraft.deleteMany({ where: mine });
  const exports = await db.dataExport.findMany({
    where: { OR: [{ requestedById: userId }, { subjectUserId: userId }] },
    select: { id: true, storageKey: true },
  });
  await db.dataExport.deleteMany({
    where: { id: { in: exports.map((item) => item.id) } },
  });
  // Their requests lose their content now (held tickets excepted).
  const requested = await db.ticket.findMany({
    where: { requesterId: userId, anonymizedAt: null },
    select: { id: true, status: true },
  });
  const anonymized: number[] = [];
  for (const ticket of requested)
    if (
      await anonymizeTicket(db, ticket.id, placeholderId, now, {
        evenIfOpen: !(FINISHED_STATUSES as readonly string[]).includes(
          ticket.status,
        ),
      })
    )
      anonymized.push(ticket.id);
  const auditRows = await redactAuditFor(db, user, name);
  const files = anonymized.length
    ? await db.attachment.findMany({
        where: { ticketId: { in: anonymized }, purgedAt: null },
        select: { id: true, storageKey: true },
      })
    : [];
  return {
    anonymizedTickets: anonymized.length,
    auditRowsRedacted: auditRows,
    exportFiles: exports
      .map((item) => item.storageKey)
      .filter((key): key is string => key !== null),
    attachmentFiles: files,
  };
}

/** JSON text of a string value, quotes included, for an exact match. */
const jsonString = (value: string) => JSON.stringify(value);

/**
 * Takes a person's name, email and IP addresses out of the audit log: rows
 * they did (actor name and IP), rows about them (label), and their name or
 * email wherever it is a whole value in changes or details. What happened,
 * when and the ids stay (the trigger allows nothing else).
 */
export async function redactAuditFor(
  db: Db,
  user: { id: number; displayName: string; email: string },
  replacement: string,
) {
  await db.$executeRaw`SET LOCAL esd.audit_maintenance = 'erasure'`;
  const values = [user.displayName, user.email].filter(
    (value) => value.length > 0,
  );
  const id = String(user.id);
  let changes = Prisma.sql`"changes"`;
  let details = Prisma.sql`"details"`;
  for (const value of values) {
    changes = Prisma.sql`replace(${changes}::text, ${jsonString(value)}, ${jsonString(replacement)})::jsonb`;
    details = Prisma.sql`replace(${details}::text, ${jsonString(value)}, ${jsonString(replacement)})::jsonb`;
  }
  const mentions = values.map(
    (value) =>
      Prisma.sql`"changes"::text LIKE ${'%' + jsonString(value) + '%'} OR "details"::text LIKE ${'%' + jsonString(value) + '%'}`,
  );
  return db.$executeRaw`
    UPDATE "AuditEvent" SET
      "actorName" = CASE WHEN "actorId" = ${user.id} THEN ${replacement} ELSE "actorName" END,
      "ipAddress" = CASE WHEN "actorId" = ${user.id} THEN NULL ELSE "ipAddress" END,
      "entityLabel" = CASE
        WHEN "entityType" = 'User' AND "entityId" = ${id}
        THEN ${replacement} ELSE "entityLabel" END,
      "changes" = CASE WHEN "changes" IS NULL THEN NULL ELSE ${changes} END,
      "details" = CASE WHEN "details" IS NULL THEN NULL ELSE ${details} END
    WHERE "actorId" = ${user.id}
      OR ("entityType" = 'User' AND "entityId" = ${id})
      OR ${Prisma.join(mentions, ' OR ')}`;
}
