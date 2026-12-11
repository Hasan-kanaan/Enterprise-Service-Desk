import { ListQuery, after, listPage, listWindow } from '../common/list-query';
import {
  attachmentSelect,
  attachmentView,
  UploadBatch,
  AttachmentStorage,
} from './attachment-storage';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { resumeAfterWaiting } from './sla';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  requireActiveActor,
  serializable,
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
    // Reading: every staff role reads notes; posting needs support work.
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
      user.role === UserRole.AGENT || user.role === UserRole.MANAGER
        ? !!(await db.ticket.findFirst({
            where: {
              AND: [{ id: ticketId }, this.visibility.supportWhere(user)],
            },
            select: { id: true },
          }))
        : false;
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
        const args = {
          where: { ticketId, ...after(position) },
          take: limit + 1,
          orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
          select: projection,
        };
        const records =
          kind === 'messages'
            ? await db.ticketMessage.findMany(args)
            : await db.ticketInternalNote.findMany(args);
        const page = listPage(records, limit);
        return {
          ticketId,
          hasMore: page.hasMore,
          nextCursor: page.nextCursor,
          cycles: (
            await db.ticketWorkCycle.findMany({
              where: {
                ticketId,
                id: {
                  in: [
                    ...new Set([
                      ...page.items.map((record) => record.createdInCycleId),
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
    const cleanup: Array<{ id: number; storageKey: string }> = [];
    const result = await serializable(this.prisma, async (db) => {
      const rows = await db.$queryRaw<
        Array<{ id: number }>
      >`SELECT id FROM "Ticket" WHERE id = ${ticketId} FOR UPDATE`;
      if (!rows.length) throw new NotFoundException('Ticket not found');
      await requireActiveActor(db, user);
      if (user.role === UserRole.AGENT) {
        await db.$queryRaw`SELECT id FROM "Subtask" WHERE "ticketId" = ${ticketId} AND "assignedAgentId" = ${user.id} ORDER BY id FOR UPDATE`;
        await db.$queryRaw`SELECT id FROM "Team" WHERE id = (SELECT "assignedTeamId" FROM "Ticket" WHERE id = ${ticketId}) FOR UPDATE`;
      }
      const context = await this.context(db, ticketId, user, kind);
      if (!context.participant) {
        if (isAdminRole(user.role))
          throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
        if (
          user.role === UserRole.MANAGER &&
          context.ticket.assignedManagerId === null
        )
          throw new ForbiddenException(
            'Claim responsibility before participating',
          );
        throw new ForbiddenException(
          'Only the people working on this ticket can write here.',
        );
      }
      if (
        user.role === UserRole.MANAGER &&
        context.ticket.assignedManagerId !== user.id &&
        context.ticket.requesterId !== user.id
      )
        throw new ForbiddenException(
          'Claim responsibility before participating',
        );
      const creation = 'clientRequestId' in dto ? dto : null;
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
          return publicRecord(
            await (kind === 'messages'
              ? db.ticketMessage.findUniqueOrThrow(select)
              : db.ticketInternalNote.findUniqueOrThrow(select)),
          );
        }
      }
      if (context.ticket.status === 'PENDING_APPROVAL')
        throw new ConflictException(
          'Messages open once the request is approved. Cancel it and submit a new request if something is wrong.',
        );
      if (!context.canPost || context.cycle?.id !== dto.expectedCycleId)
        throw new ConflictException(
          'Work cycle changed or ended; reload and review before retrying',
        );
      if (recordId !== undefined) {
        const args = { where: { id: recordId, ticketId }, select: projection };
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
            return attachmentView(
              await db.attachment.update({
                where: { id: attachmentId },
                data: { deletedAt: file.deletedAt ?? new Date() },
                select: attachmentSelect,
              }),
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
          const args = {
            where: { id: recordId },
            data: { deletedAt: record.deletedAt ?? new Date() },
            select: projection,
          };
          return publicRecord(
            await (kind === 'messages'
              ? db.ticketMessage.update(args)
              : db.ticketInternalNote.update(args)),
          );
        }
        if (record.deletedAt)
          throw new ConflictException('Deleted communication cannot be edited');
        const update = {
          where: { id: recordId },
          data: { content: dto.content, editedAt: new Date() },
          select: projection,
        };
        return publicRecord(
          await (kind === 'messages'
            ? db.ticketMessage.update(update)
            : db.ticketInternalNote.update(update)),
        );
      }
      if (!creation)
        throw new ConflictException('Creation request key is required');
      const args = {
        data: {
          ticketId,
          createdInCycleId: context.cycle.id,
          authorId: user.id,
          content: dto.content,
          createdAt: new Date(),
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
      // The first public reply from support meets the first-response target.
      if (
        kind === 'messages' &&
        context.ticket.requesterId !== user.id &&
        !context.ticket.firstRespondedAt
      )
        await db.ticket.updateMany({
          where: { id: ticketId, firstRespondedAt: null },
          data: { firstRespondedAt: new Date() },
        });
      if (kind === 'messages') {
        const requester = context.ticket.requesterId === user.id;
        await notify(
          db,
          requester
            ? await supportRecipients(db, ticketId, true)
            : [context.ticket.requesterId],
          {
            type: requester ? 'REQUESTER_MESSAGE' : 'SUPPORT_MESSAGE',
            actorUserId: user.id,
            ticketId,
          },
        );
        if (!requester)
          await notifyWatchers(db, {
            type: 'SUPPORT_MESSAGE',
            actorUserId: user.id,
            ticketId,
            requesterId: context.ticket.requesterId,
          });
      }
      if (batch) batch.used = true;
      return publicRecord(record);
    }).catch((error) => {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(
          'Request key was used concurrently; reload before retrying',
        );
      throw error;
    });
    for (const file of cleanup) {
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
