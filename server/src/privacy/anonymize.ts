import { Prisma } from '../../generated/prisma/client';

type Db = Prisma.TransactionClient;

/**
 * The shared account an anonymized ticket's requester points at. It never
 * signs in, never appears in people lists and is created on first use.
 */
export const FORMER_USER_EMAIL = 'former-user@erased.invalid';
export const FORMER_USER_NAME = 'Former user';
/** What an erased person is called from then on. */
export const formerUserName = (id: number) => `Former user #${id}`;
export const erasedEmail = (id: number) => `erased-${id}@erased.invalid`;
/** Shown wherever a staff name would be on an anonymized ticket. */
export const NAME_REMOVED = 'Name removed';
/** Closed for good: the states retention counts from. */
export const FINISHED_STATUSES = ['CLOSED', 'CANCELLED', 'DECLINED'] as const;

/** Not erased, not the placeholder: people lists and lookups use this. */
export const realPersonWhere = {
  erasedAt: null,
  NOT: { email: FORMER_USER_EMAIL },
} satisfies Prisma.UserWhereInput;

export async function formerUserId(db: Db): Promise<number> {
  const existing = await db.user.findUnique({
    where: { email: FORMER_USER_EMAIL },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await db.user.upsert({
    where: { email: FORMER_USER_EMAIL },
    create: {
      email: FORMER_USER_EMAIL,
      displayName: FORMER_USER_NAME,
      role: 'EMPLOYEE',
      status: 'INACTIVE',
      erasedAt: new Date(),
      deactivatedAt: new Date(),
    },
    update: {},
    select: { id: true },
  });
  return created.id;
}

/** Tickets under an active legal hold, or whose requester is on one. */
export const heldTicketWhere = {
  OR: [
    { legalHolds: { some: { releasedAt: null } } },
    { requester: { legalHolds: { some: { releasedAt: null } } } },
  ],
} satisfies Prisma.TicketWhereInput;

/**
 * Removes a ticket's personal content and keeps what reporting needs: its
 * number, category, priority, statuses, dates, response targets, close
 * source, decline category, team, tags, regions, links, rating scores and
 * the staff ids (Work History and analytics keep counting them; the ticket
 * page shows no staff names from then on). The requester becomes the
 * "Former user" placeholder; their id is also taken off the work history.
 * Attachments are marked removed; their files are deleted after commit by
 * the caller (see purgeRemovedFiles). Returns false if the ticket is held,
 * still open or already anonymized.
 */
export async function anonymizeTicket(
  db: Db,
  ticketId: number,
  placeholderId: number,
  now: Date,
  options: { evenIfOpen?: boolean } = {},
): Promise<boolean> {
  await db.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${ticketId} FOR UPDATE`;
  const ticket = await db.ticket.findFirst({
    where: {
      id: ticketId,
      anonymizedAt: null,
      NOT: heldTicketWhere,
      ...(options.evenIfOpen ? {} : { status: { in: [...FINISHED_STATUSES] } }),
    },
    select: {
      id: true,
      requesterId: true,
      requester: { select: { role: true } },
    },
  });
  if (!ticket) return false;
  // A staff requester's id stays on the work history like any staff id
  // (Work History and analytics keep counting it); an employee's goes.
  const requester =
    ticket.requester.role === 'EMPLOYEE' ? ticket.requesterId : -1;
  const onTicket = {
    OR: [
      { ticketId },
      { message: { ticketId } },
      { internalNote: { ticketId } },
    ],
  } satisfies Prisma.AttachmentWhereInput;
  // Files: keep a removed row on the ticket so the page can say so.
  await db.attachment.updateMany({
    where: { ...onTicket, deletedAt: null },
    data: { deletedAt: now, retentionRemoved: true },
  });
  await db.attachment.updateMany({
    where: onTicket,
    data: {
      ticketId,
      messageId: null,
      internalNoteId: null,
      filename: 'removed',
      uploaderId: placeholderId,
    },
  });
  await db.ticketMessage.deleteMany({ where: { ticketId } });
  await db.ticketInternalNote.deleteMany({ where: { ticketId } });
  await db.ticketFormSubmission.deleteMany({ where: { ticketId } });
  await db.ticketKnowledgeSuggestion.deleteMany({ where: { ticketId } });
  await db.ticketSuggestedTag.deleteMany({ where: { ticketId } });
  await db.ticketWatcher.deleteMany({ where: { ticketId } });
  await db.notification.deleteMany({
    where: { OR: [{ ticketId }, { subtask: { ticketId } }] },
  });
  await db.subtask.updateMany({
    where: { ticketId },
    data: { title: 'Subtask', description: '' },
  });
  await db.ticketWorkCycle.updateMany({
    where: { ticketId },
    data: { startReason: null, resolutionSummary: null, declineReason: null },
  });
  for (const field of ['startedById', 'endedById', 'closedById'] as const)
    await db.ticketWorkCycle.updateMany({
      where: { ticketId, [field]: requester },
      data: { [field]: placeholderId },
    });
  await db.ticketRating.updateMany({
    where: { ticketId },
    data: { comment: null },
  });
  // Approvals keep their state; who approved and what was asked go.
  await db.ticketApprover.deleteMany({ where: { approval: { ticketId } } });
  await db.ticketApproval.updateMany({
    where: { ticketId },
    data: { skipNote: null },
  });
  await db.ticketApproval.updateMany({
    where: { ticketId, recordedById: requester },
    data: { recordedById: placeholderId },
  });
  await db.ticketPriorityChange.updateMany({
    where: { ticketId, changedById: requester },
    data: { changedById: placeholderId },
  });
  await db.ticketLink.updateMany({
    where: {
      OR: [{ fromTicketId: ticketId }, { toTicketId: ticketId }],
      createdById: requester,
    },
    data: { createdById: placeholderId },
  });
  await db.ticket.update({
    where: { id: ticketId },
    data: {
      title: `Ticket #${ticketId}`,
      description: '',
      aiReason: null,
      requesterId: placeholderId,
      clientRequestId: null,
      creationHash: null,
      anonymizedAt: now,
    },
  });
  return true;
}

/**
 * Deletes an anonymized ticket and everything under it (stage 2). Audit
 * rows about it stay until their own period ends.
 */
export async function deleteAnonymizedTicket(db: Db, ticketId: number) {
  const ticket = await db.ticket.findFirst({
    where: { id: ticketId, anonymizedAt: { not: null }, NOT: heldTicketWhere },
    select: { id: true },
  });
  if (!ticket) return false;
  const files = await db.attachment.count({
    where: { ticketId, purgedAt: null },
  });
  // Files go first; a ticket whose files are not gone yet waits a day.
  if (files) return false;
  await db.attachment.deleteMany({ where: { ticketId } });
  await db.notification.deleteMany({
    where: { OR: [{ ticketId }, { subtask: { ticketId } }] },
  });
  await db.subtask.deleteMany({ where: { ticketId } });
  await db.ticketRating.deleteMany({ where: { ticketId } });
  await db.legalHold.deleteMany({ where: { ticketId } });
  await db.ticket.delete({ where: { id: ticketId } });
  return true;
}

/**
 * Replaces people's names on an anonymized ticket's response with
 * NAME_REMOVED: any object carrying a displayName. Ids stay, so the client
 * keeps working; teams (with `name`, not `displayName`) stay as they are.
 */
export function hidePeople<T>(value: T): T {
  if (Array.isArray(value)) return value.map(hidePeople) as T;
  if (value === null || typeof value !== 'object') return value;
  const proto = Object.getPrototypeOf(value) as unknown;
  // Plain objects only: dates and decimals pass through untouched.
  if (proto !== Object.prototype && proto !== null) return value;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as object))
    result[key] = key === 'displayName' ? NAME_REMOVED : hidePeople(item);
  return result as T;
}
