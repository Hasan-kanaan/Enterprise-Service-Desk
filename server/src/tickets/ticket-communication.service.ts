import { ListQuery, after, listPage, listWindow } from '../common/list-query';
import {
  attachmentSelect,
  attachmentView,
  UploadBatch,
  AttachmentStorage,
} from './attachment-storage';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { openFollowers } from './links/merged-tickets';
import { resumeAfterWaiting } from './sla';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  requireActiveActor,
  lockedTicketWrite,
  operationalStatuses,
} from '../prisma/transactions';
import { TicketVisibilityService } from './ticket-visibility.service';
import {
  ADMIN_READ_ONLY_MESSAGE,
  isAdminRole,
  isStaffRole,
} from './ticket-access';
import { TicketAuthorizationUser } from './ticket-authorization.types';
import {
  notify,
  supportRecipients,
  notifyWatchers,
  workedOnAs,
} from '../notifications/notification-events';
import {
  CreateCommunicationDto,
  EditCommunicationDto,
} from './dto/ticket-communication.dto';

const projection = {
  id: true,
  ticketId: true,
  createdInCycleId: true,
  authorId: true,
  content: true,
  createdAt: true,
  editedAt: true,
  deletedAt: true,
  attachments: { select: attachmentSelect, orderBy: { id: 'asc' as const } },
  author: { select: { id: true, displayName: true } },
} as const;
const copiesOf = (id: number) => ({
  copyOfId: id,
  createdInCycle: { outcome: null },
});
const isSupportRole = (role: UserRole) =>
  role === UserRole.AGENT || role === UserRole.MANAGER;
const person = { select: { id: true, displayName: true } } as const;
function publicRecord<
  T extends {
    content: string;
    deletedAt: Date | null;
    attachments: Array<{
      id: number;
      filename: string;
      contentType: string;
      byteSize: number;
      createdAt: Date;
      deletedAt: Date | null;
    }>;
  },
>(record: T) {
  return {
    ...record,
    content: record.deletedAt ? null : record.content,
    attachments: record.attachments.map((file) =>
      attachmentView(
        record.deletedAt
          ? { ...file, deletedAt: file.deletedAt ?? record.deletedAt }
          : file,
      ),
    ),
  };
}
const WRITERS_ONLY_MESSAGE =
  'Only the requester, agents and managers can write here.';
const PENDING_APPROVAL_MESSAGE =
  'Messages open once the request is approved. Cancel it and submit a new request if something is wrong.';
const ENDED_MESSAGE =
  'This request has ended, so nobody can write in it now. It can be reopened on its page.';

export type ReplyAccess = {
  title: string;
  cycleId: number | null;
  refusal: string | null;
};
export type LatestMessage = {
  ticketId: number;
  sourceId: number;
  authorId: number;
  authorName: string;
  fromRequester: boolean;
  createdAt: Date;
};

export type CommunicationKind = 'messages' | 'internal-notes';

@Injectable()
export class TicketCommunicationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
    private readonly storage: AttachmentStorage,
  ) {}

  private async context(
    db: Prisma.TransactionClient,
    ticketId: number,
    user: TicketAuthorizationUser,
    kind: CommunicationKind,
  ) {
    // Reading: every staff role reads notes; agents and managers post.
    const where =
      kind === 'internal-notes'
        ? this.visibility.notesReadWhere(user)
        : this.visibility.readWhere(user);
    const ticket = await db.ticket.findFirst({
      where: { AND: [{ id: ticketId }, where] },
      include: { workCycles: { orderBy: { sequenceNumber: 'desc' }, take: 1 } },
    });
    if (!ticket) throw new NotFoundException('Ticket communication not found');
    const cycle = ticket.workCycles[0];
    const support =
      (user.role === UserRole.AGENT || user.role === UserRole.MANAGER) &&
      ticket.status !== 'PENDING_APPROVAL';
    const participant =
      support || (kind === 'messages' && ticket.requesterId === user.id);
    const canPost =
      !!cycle &&
      cycle.outcome === null &&
      operationalStatuses.includes(
        ticket.status as (typeof operationalStatuses)[number],
      ) &&
      participant;
    const canReadNotes = isStaffRole(user.role);
    return { ticket, cycle, canPost, canReadNotes, participant };
  }

  replyAccess(
    ticketId: number,
    user: TicketAuthorizationUser,
  ): Promise<ReplyAccess> {
    return this.prisma.$transaction(async (db) => {
      const context = await this.context(db, ticketId, user, 'messages');
      const refusal = context.canPost
        ? null
        : isAdminRole(user.role) && !context.participant
          ? ADMIN_READ_ONLY_MESSAGE
          : !context.participant
            ? WRITERS_ONLY_MESSAGE
            : context.ticket.status === 'PENDING_APPROVAL'
              ? PENDING_APPROVAL_MESSAGE
              : ENDED_MESSAGE;
      return {
        title: context.ticket.title,
        cycleId: context.cycle?.id ?? null,
        refusal,
      };
    });
  }

  async latestMessages(
    ticketIds: number[],
    user: TicketAuthorizationUser,
  ): Promise<LatestMessage[]> {
    const readable = await this.prisma.ticket.findMany({
      where: {
        AND: [{ id: { in: ticketIds } }, this.visibility.readWhere(user)],
      },
      select: { id: true },
    });
    if (!readable.length) return [];
    const ids = readable.map(({ id }) => id);
    return this.prisma.$queryRaw<LatestMessage[]>`
      WITH source AS (
        SELECT ticket."id", ticket."id" AS main, ticket."requesterId",
               NULL::timestamp AS since
        FROM "Ticket" ticket WHERE ticket."id" = ANY(${ids}::int[])
        UNION ALL
        SELECT ticket."id", ticket."mergedIntoId", ticket."requesterId",
               ticket."mergedAt"
        FROM "Ticket" ticket
        WHERE ticket."mergedIntoId" = ANY(${ids}::int[])
          AND ${isStaffRole(user.role)}::boolean
      )
      SELECT DISTINCT ON (source.main, source."id")
             source.main AS "ticketId", source."id" AS "sourceId",
             message."authorId", message."createdAt",
             author."displayName" AS "authorName",
             message."authorId" = source."requesterId" AS "fromRequester"
      FROM source
      JOIN "TicketMessage" message ON message."ticketId" = source."id"
      JOIN "User" author ON author."id" = message."authorId"
      WHERE message."deletedAt" IS NULL
        AND (source.since IS NULL OR message."createdAt" >= source.since)
      ORDER BY source.main, source."id", message."createdAt" DESC,
               message."id" DESC
    `;
  }

  read(
    ticketId: number,
    user: TicketAuthorizationUser,
    kind: CommunicationKind,
    query: ListQuery = {},
  ) {
    const { limit, position } = listWindow(query);
    return this.prisma.$transaction(
      async (db) => {
        const context = await this.context(db, ticketId, user, kind);
        const merged =
          kind === 'messages' && isStaffRole(user.role)
            ? await db.ticket.findMany({
                where: { mergedIntoId: ticketId },
                select: { id: true, mergedAt: true, requester: person },
              })
            : [];
        const visible: Prisma.TicketMessageWhereInput = {
          OR: [
            { ticketId },
            ...merged.map(({ id, mergedAt }) => ({
              ticketId: id,
              createdAt: { gte: mergedAt! },
            })),
          ],
        };
        const inConversation: Prisma.TicketMessageWhereInput = merged.length
          ? {
              AND: [
                visible,
                { OR: [{ copyOfId: null }, { NOT: { copyOf: visible } }] },
              ],
            }
          : { ticketId };
        const args = {
          where: { ticketId, ...after(position) },
          take: limit + 1,
          orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
          select: projection,
        };
        const records =
          kind === 'messages'
            ? await db.ticketMessage.findMany({
                ...args,
                where: { AND: [inConversation, after(position)] },
              })
            : await db.ticketInternalNote.findMany(args);
        const kept = { where: { ticketId, deletedAt: null } };
        const total =
          kind === 'messages'
            ? await db.ticketMessage.count({
                where: { AND: [inConversation, { deletedAt: null }] },
              })
            : await db.ticketInternalNote.count(kept);
        const page = listPage(records, limit);
        const origins = new Map(
          merged.map(({ id, requester }) => [id, { ticketId: id, requester }]),
        );
        const ownCycles = page.items.some((r) => r.ticketId !== ticketId)
          ? await db.ticketWorkCycle.findMany({
              where: { ticketId },
              orderBy: { sequenceNumber: 'desc' },
              select: { id: true, startedAt: true },
            })
          : [];
        const cycleOf = (record: (typeof page.items)[number]) =>
          record.ticketId === ticketId
            ? record.createdInCycleId
            : (
                ownCycles.find((c) => c.startedAt <= record.createdAt) ??
                ownCycles[ownCycles.length - 1]
              ).id;
        const sent = await this.sentTogether(db, user, kind, page.items);
        return {
          ticketId,
          total,
          hasMore: page.hasMore,
          nextCursor: page.nextCursor,
          cycles: (
            await db.ticketWorkCycle.findMany({
              where: {
                ticketId,
                id: {
                  in: [
                    ...new Set([
                      ...page.items.map(cycleOf),
                      ...(context.cycle ? [context.cycle.id] : []),
                    ]),
                  ],
                },
              },
              orderBy: { sequenceNumber: 'desc' },
              select: {
                id: true,
                sequenceNumber: true,
                type: true,
                outcome: true,
              },
            })
          ).map((cycle) => ({ ...cycle, isEnded: cycle.outcome !== null })),
          currentCycleId: context.cycle?.id ?? null,
          canPost: context.canPost,
          canReadNotes: context.canReadNotes,
          records: page.items.reverse().map((record) => ({
            ...publicRecord(record),
            createdInCycleId: cycleOf(record),
            ...(origins.has(record.ticketId)
              ? { origin: origins.get(record.ticketId) }
              : {}),
            ...(sent.has(record.id) ? { sentTo: sent.get(record.id) } : {}),
            canDelete:
              context.canPost &&
              !record.deletedAt &&
              record.authorId === user.id &&
              record.createdInCycleId === context.cycle?.id,
            canEdit:
              !record.deletedAt &&
              context.canPost &&
              record.authorId === user.id &&
              record.createdInCycleId === context.cycle?.id,
          })),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private async sentTogether(
    db: Prisma.TransactionClient,
    user: TicketAuthorizationUser,
    kind: CommunicationKind,
    records: { id: number; ticketId: number }[],
  ) {
    const sent = new Map<
      number,
      { ticketId: number; requester: { id: number; displayName: string } }[]
    >();
    if (kind !== 'messages' || !isStaffRole(user.role) || !records.length)
      return sent;
    const copies = await db.ticketMessage.findMany({
      where: { copyOfId: { in: records.map(({ id }) => id) } },
      orderBy: { id: 'asc' },
      select: { copyOfId: true, ticketId: true },
    });
    if (!copies.length) return sent;
    const primaries = records.filter(({ id }) =>
      copies.some(({ copyOfId }) => copyOfId === id),
    );
    const tickets = await db.ticket.findMany({
      where: {
        id: { in: [...primaries, ...copies].map((row) => row.ticketId) },
      },
      select: { id: true, requester: person },
    });
    const target = (ticketId: number) => ({
      ticketId,
      requester: tickets.find(({ id }) => id === ticketId)!.requester,
    });
    for (const { id, ticketId } of primaries)
      sent.set(id, [
        target(ticketId),
        ...copies
          .filter(({ copyOfId }) => copyOfId === id)
          .map((copy) => target(copy.ticketId)),
      ]);
    return sent;
  }

  private async targets(
    db: Prisma.TransactionClient,
    user: TicketAuthorizationUser,
    ticket: { id: number },
    sendTo: 'ALL' | number[],
    files: number,
  ) {
    const followers = await openFollowers(db, ticket.id);
    const chosen =
      sendTo === 'ALL' ? [ticket.id, ...followers.map(({ id }) => id)] : sendTo;
    if (
      chosen.some(
        (id) => id !== ticket.id && !followers.some((f) => f.id === id),
      )
    )
      throw new BadRequestException(
        'Choose only tickets that are merged into this one.',
      );
    if (files && chosen.some((id) => id !== ticket.id))
      throw new BadRequestException(
        "Files can only go to this ticket's own requester. Send the message to the others without files.",
      );
    return {
      own: chosen.includes(ticket.id),
      others: followers.filter(({ id }) => chosen.includes(id)),
    };
  }

  private async answered(
    db: Prisma.TransactionClient,
    ticket: { id: number; requesterId: number; firstRespondedAt: Date | null },
    actorUserId: number,
  ) {
    if (!ticket.firstRespondedAt)
      await db.ticket.updateMany({
        where: { id: ticket.id, firstRespondedAt: null },
        data: { firstRespondedAt: new Date() },
      });
    const event = {
      type: 'SUPPORT_MESSAGE' as const,
      actorUserId,
      ticketId: ticket.id,
    };
    await notify(db, [ticket.requesterId], event);
    await notifyWatchers(db, { ...event, requesterId: ticket.requesterId });
  }

  async write(
    ticketId: number,
    user: TicketAuthorizationUser,
    kind: CommunicationKind,
    dto: EditCommunicationDto | CreateCommunicationDto,
    recordId?: number,
    batch?: UploadBatch,
    deleting = false,
    attachmentId?: number,
  ) {
    const attempt = () =>
      lockedTicketWrite(this.prisma, ticketId, async (db) => {
        const cleanup: Array<{ id: number; storageKey: string }> = [];
        const done = <V>(value: V, used = false) => ({ value, cleanup, used });
        await requireActiveActor(db, user, 'share');
        const context = await this.context(db, ticketId, user, kind);
        if (!context.participant) {
          if (isAdminRole(user.role))
            throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
          throw new ForbiddenException(WRITERS_ONLY_MESSAGE);
        }
        const creation = 'clientRequestId' in dto ? dto : null;
        const sendTo =
          creation?.sendTo && creation.sendTo !== 'REQUESTER'
            ? creation.sendTo
            : null;
        if (sendTo && (kind !== 'messages' || !isSupportRole(user.role)))
          throw new ForbiddenException(
            'Only support can choose who gets a reply.',
          );
        const creationHash = createHash('sha256')
          .update(
            JSON.stringify([
              ticketId,
              dto.expectedCycleId,
              dto.content,
              ...(batch?.files.length
                ? [
                    batch.files.map(
                      ({ filename, contentType, byteSize, digest }) => ({
                        filename,
                        contentType,
                        byteSize,
                        digest,
                      }),
                    ),
                  ]
                : []),
              ...(sendTo ? [{ sendTo }] : []),
            ]),
          )
          .digest('hex');
        if (creation) {
          const args = {
            where: {
              authorId_clientRequestId: {
                authorId: user.id,
                clientRequestId: creation.clientRequestId,
              },
            },
          };
          const existing =
            kind === 'messages'
              ? await db.ticketMessage.findUnique(args)
              : await db.ticketInternalNote.findUnique(args);
          if (existing) {
            if (existing.creationHash !== creationHash)
              throw new ConflictException(
                'Request key was already used for different content',
              );
            const select = { where: { id: existing.id }, select: projection };
            return done(
              publicRecord(
                await (kind === 'messages'
                  ? db.ticketMessage.findUniqueOrThrow(select)
                  : db.ticketInternalNote.findUniqueOrThrow(select)),
              ),
            );
          }
        }
        if (context.ticket.status === 'PENDING_APPROVAL')
          throw new ConflictException(PENDING_APPROVAL_MESSAGE);
        if (!context.canPost || context.cycle?.id !== dto.expectedCycleId)
          throw new ConflictException(
            'This ticket was closed or reopened while you were writing, so nothing was sent. Load the latest version, then check your text.',
          );
        if (recordId !== undefined) {
          const args = {
            where: { id: recordId, ticketId },
            select: projection,
          };
          const record =
            kind === 'messages'
              ? await db.ticketMessage.findFirst(args)
              : await db.ticketInternalNote.findFirst(args);
          if (!record) throw new NotFoundException('Communication not found');
          if (record.authorId !== user.id)
            throw new ForbiddenException(
              'Only the author may change this record',
            );
          if (record.createdInCycleId !== context.cycle.id)
            throw new ConflictException(
              'Previous-cycle communication is permanently read-only',
            );
          if (deleting) {
            if (attachmentId !== undefined) {
              if (record.deletedAt)
                throw new ConflictException('Parent communication was deleted');
              const file = record.attachments.find(
                (file) => file.id === attachmentId,
              );
              if (!file) throw new NotFoundException('Attachment not found');
              cleanup.push(
                await db.attachment.findUniqueOrThrow({
                  where: { id: attachmentId },
                  select: { id: true, storageKey: true },
                }),
              );
              return done(
                attachmentView(
                  await db.attachment.update({
                    where: { id: attachmentId },
                    data: { deletedAt: file.deletedAt ?? new Date() },
                    select: attachmentSelect,
                  }),
                ),
              );
            }
            const where =
              kind === 'messages'
                ? { messageId: recordId }
                : { internalNoteId: recordId };
            cleanup.push(
              ...(await db.attachment.findMany({
                where,
                select: { id: true, storageKey: true },
              })),
            );
            await db.attachment.updateMany({
              where: { ...where, deletedAt: null },
              data: { deletedAt: record.deletedAt ?? new Date() },
            });
            if (kind === 'messages')
              await db.ticketMessage.updateMany({
                where: { ...copiesOf(recordId), deletedAt: null },
                data: { deletedAt: new Date() },
              });
            const args = {
              where: { id: recordId },
              data: { deletedAt: record.deletedAt ?? new Date() },
              select: projection,
            };
            return done(
              publicRecord(
                await (kind === 'messages'
                  ? db.ticketMessage.update(args)
                  : db.ticketInternalNote.update(args)),
              ),
            );
          }
          if (record.deletedAt)
            throw new ConflictException(
              'Deleted communication cannot be edited',
            );
          if (kind === 'messages')
            await db.ticketMessage.updateMany({
              where: { ...copiesOf(recordId), deletedAt: null },
              data: { content: dto.content, editedAt: new Date() },
            });
          const update = {
            where: { id: recordId },
            data: { content: dto.content, editedAt: new Date() },
            select: projection,
          };
          return done(
            publicRecord(
              await (kind === 'messages'
                ? db.ticketMessage.update(update)
                : db.ticketInternalNote.update(update)),
            ),
          );
        }
        if (!creation)
          throw new ConflictException('Creation request key is required');
        const { own, others } = sendTo
          ? await this.targets(
              db,
              user,
              context.ticket,
              sendTo,
              batch?.files.length ?? 0,
            )
          : { own: true, others: [] };
        const first = own
          ? { ticketId, createdInCycleId: context.cycle.id }
          : {
              ticketId: others[0].id,
              createdInCycleId: others[0].workCycles[0].id,
            };
        const createdAt = new Date();
        const args = {
          data: {
            ...first,
            authorId: user.id,
            content: dto.content,
            createdAt,
            clientRequestId: creation.clientRequestId,
            creationHash,
            attachments: {
              create: (batch?.files ?? []).map(({ digest, ...file }) => {
                void digest; // Digest participates in upload validation, not persistence.
                return { ...file, uploaderId: user.id };
              }),
            },
          },
          select: projection,
        };
        const record =
          kind === 'messages'
            ? await db.ticketMessage.create(args)
            : await db.ticketInternalNote.create(args);
        for (const other of others) {
          if (other.id !== first.ticketId)
            await db.ticketMessage.create({
              data: {
                ticketId: other.id,
                createdInCycleId: other.workCycles[0].id,
                authorId: user.id,
                content: dto.content,
                createdAt,
                clientRequestId: randomUUID(),
                creationHash,
                copyOfId: record.id,
              },
            });
          await this.answered(db, other, user.id);
        }
        if (!own) return done(publicRecord(record), true);
        if (
          kind === 'messages' &&
          context.ticket.requesterId === user.id &&
          context.ticket.status === 'WAITING_FOR_EMPLOYEE'
        )
          await db.ticket.update({
            where: { id: ticketId },
            data: {
              status: 'IN_PROGRESS',
              waitingSince: null,
              ...resumeAfterWaiting(context.ticket, new Date()),
            },
          });
        if (kind === 'messages') {
          if (context.ticket.requesterId === user.id)
            await notify(db, await supportRecipients(db, ticketId), {
              type: 'REQUESTER_MESSAGE',
              actorUserId: user.id,
              ticketId: await workedOnAs(db, ticketId),
            });
          else await this.answered(db, context.ticket, user.id);
        }
        return done(publicRecord(record), true);
      });
    const duplicateKey = (error: unknown) =>
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002';
    const outcome = await attempt()
      .catch((error) => {
        if (duplicateKey(error) && 'clientRequestId' in dto) return attempt();
        throw error;
      })
      .catch((error) => {
        if (duplicateKey(error))
          throw new ConflictException(
            'Request key was used concurrently; reload before retrying',
          );
        throw error;
      });
    if (batch && outcome.used) batch.used = true;
    const result = outcome.value;
    for (const file of outcome.cleanup) {
      try {
        await this.storage.remove(file.storageKey);
        // The daily retention run retries any file not marked purged.
        await this.prisma.attachment.update({
          where: { id: file.id },
          data: { purgedAt: new Date() },
        });
      } catch {
        new Logger('AttachmentCleanup').error(
          `Tombstoned attachment ${file.id} cleanup failed; retry required`,
        );
      }
    }
    return result;
  }
}
