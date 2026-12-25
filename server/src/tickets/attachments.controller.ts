import {
  Controller,
  Get,
  Logger,
  NotFoundException,
  Param,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import type { Response } from 'express';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { TicketVisibilityService } from './ticket-visibility.service';
import {
  AttachmentStorage,
  attachmentSelect,
  isMissingAttachmentError,
  FILE_NO_LONGER_AVAILABLE,
} from './attachment-storage';

type Request = { user: { sub: number; role: UserRole } };
@Controller('tickets')
@UseGuards(AuthGuard, RolesGuard)
@Roles(
  UserRole.EMPLOYEE,
  UserRole.AGENT,
  UserRole.MANAGER,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
)
export class AttachmentsController {
  private readonly logger = new Logger(AttachmentsController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
    private readonly storage: AttachmentStorage,
  ) {}

  @Get(':ticketId/attachments')
  list(
    @Param('ticketId', ParseIdPipe) ticketId: number,
    @Req() request: Request,
  ) {
    return this.prisma.$transaction(
      async (db) => {
        const ticket = await db.ticket.findFirst({
          where: {
            AND: [
              { id: ticketId },
              this.visibility.readWhere({
                id: request.user.sub,
                role: request.user.role,
              }),
            ],
          },
          select: { id: true },
        });
        if (!ticket) throw new NotFoundException('Ticket not found');
        return db.attachment.findMany({
          where: { ticketId },
          select: attachmentSelect,
          orderBy: { id: 'asc' },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  @Get('attachments/:attachmentId/download')
  async download(
    @Param('attachmentId', ParseIdPipe) id: number,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.prisma.$transaction(
      async (db) => {
        const file = await db.attachment.findUnique({
          where: { id },
          include: {
            message: { select: { ticketId: true, deletedAt: true } },
            internalNote: { select: { ticketId: true, deletedAt: true } },
          },
        });
        if (
          !file ||
          file.deletedAt ||
          file.message?.deletedAt ||
          file.internalNote?.deletedAt ||
          (file.internalNoteId !== null &&
            request.user.role === UserRole.EMPLOYEE)
        )
          throw new NotFoundException('Attachment not found');
        const actor = { id: request.user.sub, role: request.user.role };
        const ticketId =
          file.ticketId ??
          file.message?.ticketId ??
          file.internalNote?.ticketId;
        // Note files go with the notes: every staff role reads them.
        const access = file.internalNoteId
          ? this.visibility.notesReadWhere(actor)
          : this.visibility.readWhere(actor);
        const ticket = await db.ticket.findFirst({
          where: { AND: [{ id: ticketId }, access] },
          select: { id: true },
        });
        // Approvers read the files attached at submission, nothing else.
        const approver =
          !ticket && file.ticketId !== null
            ? await db.ticketApprover.findFirst({
                where: {
                  userId: actor.id,
                  approval: {
                    ticketId: file.ticketId,
                    // Files added after the decision are support's business.
                    OR: [
                      { decidedAt: null },
                      { decidedAt: { gte: file.createdAt } },
                    ],
                  },
                },
                select: { id: true },
              })
            : null;
        if (!ticket && !approver)
          throw new NotFoundException('Attachment not found');
        return {
          storageKey: file.storageKey,
          filename: file.filename,
          contentType: file.contentType,
          byteSize: file.byteSize,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const stream = this.storage.stream(result.storageKey);
    const file = new StreamableFile(stream, {
      type: result.contentType,
      disposition: `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(result.filename).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`,
      length: result.byteSize,
    });
    file.setErrorHandler((error, streamResponse) => {
      if (streamResponse.headersSent) {
        streamResponse.end();
        return;
      }
      const missing = isMissingAttachmentError(error);
      streamResponse.statusCode = missing ? 404 : 503;
      streamResponse.send(
        JSON.stringify({
          statusCode: missing ? 404 : 503,
          message: missing
            ? FILE_NO_LONGER_AVAILABLE
            : 'Attachment storage download failed',
        }),
      );
    });
    file.setErrorLogger((error) => {
      const missing = isMissingAttachmentError(error);
      this.logger.error(
        `Attachment stream failed: status=${missing ? 404 : 503}`,
      );
    });
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader(
      'Content-Security-Policy',
      "sandbox; default-src 'none'",
    );
    return file;
  }
}
