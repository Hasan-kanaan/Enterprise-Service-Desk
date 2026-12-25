import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { startJob } from '../../common/job-timer';
import { randomUUID } from 'node:crypto';
import {
  DataExport,
  DataExportFormat,
  DataExportKind,
  Prisma,
  UserRole,
} from '../../../generated/prisma/client';
import { recordAudit } from '../../audit/audit';
import { notify } from '../../notifications/notification-events';
import { trackWorkerRun } from '../../observability/worker-runs';
import { PrismaService } from '../../prisma/prisma.service';
import { requireActiveActor } from '../../prisma/transactions';
import { runtimeSettings } from '../../settings/runtime-settings';
import { AttachmentStorage } from '../../tickets/attachment-storage';
import { ListTicketsDto } from '../../tickets/dto/list-tickets.dto';
import { isStaffRole } from '../../tickets/ticket-access';
import { TicketVisibilityService } from '../../tickets/ticket-visibility.service';
import { WorkHistoryService } from '../../tickets/work-history.service';
import { realPersonWhere } from '../anonymize';
import { csvDocument } from './csv';
import {
  personZip,
  README,
  ticketsCsv,
  ticketsJsonl,
} from './data-export.builders';
import {
  DATA_EXPORT_POLL_INTERVAL_MS,
  DATA_EXPORT_STUCK_MS,
  DATA_EXPORT_TTL_MS,
  MY_DATA_INTERVAL_MS,
} from './data-export.config';
import { ZipWriter } from './zip';

export type ExportActor = {
  id: number;
  role: UserRole;
  sessionVersion?: number;
};
export type ExportRequest = {
  kind: DataExportKind;
  format?: DataExportFormat;
  filters?: ListTicketsDto;
  reason?: string;
  subjectUserId?: number;
};

/** The list filters an export keeps (paging and sorting do not apply). */
const FILTER_KEYS = [
  'teamId',
  'assignedAgentId',
  'noAgent',
  'requesterId',
  'createdFrom',
  'createdTo',
  'categoryId',
  'statuses',
  'active',
  'rating',
  'priorities',
  'sla',
  'stale',
  'search',
] as const;

export function cleanFilters(filters: ListTicketsDto = {}) {
  const result: Record<string, string | number> = {};
  for (const key of FILTER_KEYS) {
    const value = (filters as Record<string, unknown>)[key];
    if (typeof value === 'string' || typeof value === 'number')
      result[key] = value;
  }
  return result;
}

const exportView = {
  id: true,
  kind: true,
  format: true,
  filters: true,
  reason: true,
  status: true,
  ticketCount: true,
  byteSize: true,
  error: true,
  createdAt: true,
  finishedAt: true,
  expiresAt: true,
  subject: { select: { id: true, displayName: true } },
} satisfies Prisma.DataExportSelect;

const MANAGERS_AND_ADMINS: UserRole[] = ['MANAGER', 'ADMIN', 'SUPER_ADMIN'];

@Injectable()
export class DataExportService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger('DataExport');
  private stop?: () => void;
  private running?: Promise<unknown>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: AttachmentStorage,
    private readonly visibility: TicketVisibilityService,
    private readonly workHistory: WorkHistoryService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.DATA_EXPORT_WORKER === 'off') return;
    this.stop = startJob(() => this.tick(), DATA_EXPORT_POLL_INTERVAL_MS);
  }

  async onModuleDestroy() {
    this.stop?.();
    await this.running;
  }

  /** One worker pass; overlapping calls share it (tests call this directly). */
  tick() {
    if (this.running) return this.running;
    this.running = trackWorkerRun('dataExports', () => this.work())
      .catch((error: unknown) =>
        this.logger.error({ msg: 'Export worker failed', error }),
      )
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  /** Asks for an export; the worker builds it. Audited; all-tickets alerts. */
  async request(actor: ExportActor, body: ExportRequest) {
    const kind = body.kind;
    const reason = body.reason?.trim() || null;
    const format: DataExportFormat =
      kind === 'MY_DATA' || kind === 'PERSON_DATA'
        ? 'ZIP'
        : kind === 'MY_WORK'
          ? 'CSV'
          : (body.format ?? 'CSV');
    if (
      kind === 'MY_WORK' &&
      actor.role !== 'AGENT' &&
      actor.role !== 'MANAGER'
    )
      throw new ForbiddenException(
        'My work exports are for agents and managers',
      );
    if (kind === 'ALL_TICKETS' && !MANAGERS_AND_ADMINS.includes(actor.role))
      throw new ForbiddenException(
        'Exporting all tickets is for managers and administrators',
      );
    if (kind === 'PERSON_DATA' && actor.role !== 'SUPER_ADMIN')
      throw new ForbiddenException(
        "Only the super admin exports another person's data",
      );
    if (
      (kind === 'ALL_TICKETS' || kind === 'PERSON_DATA') &&
      (!reason || reason.length < 10)
    )
      throw new BadRequestException(
        'Say why you need this export (at least 10 characters)',
      );
    const filters = kind === 'ALL_TICKETS' ? cleanFilters(body.filters) : {};
    const now = new Date();
    try {
      return await this.prisma.$transaction(async (db) => {
        const user = await requireActiveActor(db, actor);
        if (kind === 'MY_DATA') {
          const recent = await db.dataExport.findFirst({
            where: {
              requestedById: actor.id,
              kind: 'MY_DATA',
              status: { not: 'FAILED' },
              createdAt: { gt: new Date(now.getTime() - MY_DATA_INTERVAL_MS) },
            },
            select: { createdAt: true },
          });
          // 429 like the other limits; retryAfter (seconds) says when it frees up.
          if (recent)
            throw new HttpException(
              {
                statusCode: HttpStatus.TOO_MANY_REQUESTS,
                message:
                  'You can download your data once a day. Try again tomorrow.',
                retryAfter: Math.ceil(
                  (recent.createdAt.getTime() +
                    MY_DATA_INTERVAL_MS -
                    now.getTime()) /
                    1000,
                ),
              },
              HttpStatus.TOO_MANY_REQUESTS,
            );
        }
        let subject: { id: number; displayName: string } | null = null;
        if (kind === 'PERSON_DATA') {
          if (!body.subjectUserId)
            throw new BadRequestException('Choose the person');
          subject = await db.user.findFirst({
            where: { id: body.subjectUserId, ...realPersonWhere },
            select: { id: true, displayName: true },
          });
          if (!subject) throw new NotFoundException('Person not found');
        }
        let ticketCount: number | null = null;
        if (kind === 'ALL_TICKETS') {
          ticketCount = await db.ticket.count({
            where: this.visibility.exportWhere(
              actor,
              filters as ListTicketsDto,
            ),
          });
          const cap = runtimeSettings().ticketExportMaxTickets;
          if (ticketCount > cap)
            throw new BadRequestException(
              `These filters match ${ticketCount.toLocaleString('en-US')} tickets; one export holds at most ${cap.toLocaleString('en-US')}. Narrow the filters (for example the dates) and export in parts.`,
            );
          if (ticketCount === 0)
            throw new BadRequestException('No tickets match these filters');
        }
        const created = await db.dataExport.create({
          data: {
            requestedById: actor.id,
            kind,
            format,
            filters: filters,
            reason,
            subjectUserId: subject?.id ?? null,
            ticketCount,
          },
          select: exportView,
        });
        await recordAudit(db, {
          action: 'data.export_requested',
          entityType: 'DataExport',
          entityId: created.id,
          entityLabel: exportLabel(kind),
          details: {
            kind,
            format,
            ...(Object.keys(filters).length ? { filters } : {}),
            ...(ticketCount !== null ? { ticketCount } : {}),
            ...(reason ? { reason } : {}),
            ...(subject
              ? { subject: subject.displayName, subjectId: subject.id }
              : {}),
          },
        });
        if (kind === 'ALL_TICKETS') {
          const superAdmins = await db.user.findMany({
            where: { role: 'SUPER_ADMIN', status: 'ACTIVE' },
            select: { id: true },
          });
          // Everyone but the exporter (notify skips the actor): a super
          // admin's own export is in the audit log.
          await notify(
            db,
            superAdmins.map((admin) => admin.id),
            {
              type: 'DATA_EXPORT_REQUESTED',
              actorUserId: user.id,
              dataExportId: created.id,
            },
          );
        }
        return created;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(
          'You already have an export being prepared. Wait for it to finish.',
        );
      throw error;
    }
  }

  /** The person's own exports, newest first. */
  mine(actor: ExportActor) {
    return this.prisma.dataExport.findMany({
      where: { requestedById: actor.id },
      orderBy: { id: 'desc' },
      take: 20,
      select: exportView,
    });
  }

  /** Every export, for the super admin's data protection page. */
  all() {
    return this.prisma.dataExport.findMany({
      orderBy: { id: 'desc' },
      take: 100,
      select: {
        ...exportView,
        requestedBy: { select: { id: true, displayName: true, role: true } },
      },
    });
  }

  /** Only the person who asked, while signed in, within 24 hours. */
  async download(actor: ExportActor, id: number) {
    const item = await this.prisma.dataExport.findFirst({
      where: { id, requestedById: actor.id },
    });
    if (!item) throw new NotFoundException('Export not found');
    if (
      item.status === 'EXPIRED' ||
      (item.expiresAt && item.expiresAt <= new Date())
    )
      throw new GoneException(
        'This export has expired. Ask for a new one if you still need it.',
      );
    if (item.status !== 'READY' || !item.storageKey)
      throw new ConflictException('This export is not ready yet');
    const bytes = await this.storage.read(item.storageKey);
    await recordAudit(this.prisma, {
      action: 'data.export_downloaded',
      entityType: 'DataExport',
      entityId: item.id,
      entityLabel: exportLabel(item.kind),
    });
    return { bytes, filename: fileName(item), format: item.format };
  }

  /** Expire old files, fail interrupted runs, then build one queued export. */
  private async work() {
    const now = new Date();
    const expired = await this.prisma.dataExport.findMany({
      where: { status: 'READY', expiresAt: { lte: now } },
      select: { id: true, storageKey: true },
      take: 100,
    });
    for (const item of expired) {
      if (item.storageKey)
        await this.storage.remove(item.storageKey).catch(() => undefined);
      await this.prisma.dataExport.update({
        where: { id: item.id },
        data: { status: 'EXPIRED', storageKey: null },
      });
    }
    await this.prisma.dataExport.updateMany({
      where: {
        status: 'RUNNING',
        startedAt: { lt: new Date(now.getTime() - DATA_EXPORT_STUCK_MS) },
      },
      data: {
        status: 'FAILED',
        error: 'Interrupted; ask for the export again',
        finishedAt: now,
      },
    });
    const claimed = await this.prisma.$queryRaw<{ id: number }[]>`
      UPDATE "DataExport" SET "status" = 'RUNNING', "startedAt" = now()
      WHERE id = (
        SELECT id FROM "DataExport" WHERE "status" = 'QUEUED'
        ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING id`;
    if (!claimed.length) return 0;
    await this.build(claimed[0].id);
    return 1;
  }

  /** Builds one export (tests call this through tick). */
  private async build(id: number) {
    const item = await this.prisma.dataExport.findUniqueOrThrow({
      where: { id },
      include: {
        requestedBy: { select: { id: true, role: true, status: true } },
      },
    });
    const key = randomUUID();
    try {
      if (item.requestedBy.status !== 'ACTIVE')
        throw new Error('The account that asked is no longer active');
      const { bytes, count } = await this.content(item);
      await this.storage.put(key, bytes);
      const finishedAt = new Date();
      await this.prisma.dataExport.update({
        where: { id },
        data: {
          status: 'READY',
          storageKey: key,
          byteSize: bytes.length,
          ticketCount: count,
          finishedAt,
          expiresAt: new Date(finishedAt.getTime() + DATA_EXPORT_TTL_MS),
        },
      });
    } catch (error: unknown) {
      await this.storage.remove(key).catch(() => undefined);
      this.logger.error({ msg: 'Export failed', exportId: id, error });
      await this.prisma.dataExport.update({
        where: { id },
        data: {
          status: 'FAILED',
          finishedAt: new Date(),
          error: 'The export could not be built. Try again later.',
        },
      });
    }
  }

  private async content(
    item: DataExport & { requestedBy: { id: number; role: UserRole } },
  ): Promise<{ bytes: Buffer; count: number }> {
    const viewer = { id: item.requestedBy.id, role: item.requestedBy.role };
    const cap = runtimeSettings().ticketExportMaxTickets;
    return this.prisma.$transaction(
      async (db) => {
        switch (item.kind) {
          case 'MY_DATA':
            // Staff read internal notes; on their own requests too.
            return personZip(db, this.storage, viewer.id, {
              viewer,
              notes: isStaffRole(viewer.role),
              cap,
              own: true,
            });
          case 'PERSON_DATA':
            return personZip(db, this.storage, item.subjectUserId!, {
              viewer,
              notes: true,
              cap,
            });
          case 'MY_WORK':
            return this.myWork(viewer, cap);
          case 'ALL_TICKETS': {
            const where = this.visibility.exportWhere(
              viewer,
              item.filters as ListTicketsDto,
            );
            if (item.format === 'CSV') return ticketsCsv(db, viewer, where);
            const built = await ticketsJsonl(db, viewer, where, true);
            const zip = new ZipWriter();
            zip.add('tickets.csv', built.csv);
            zip.add('tickets.jsonl', built.jsonl);
            zip.add(
              'README.txt',
              README(`Ticket export #${item.id}`, [
                'tickets.csv: one row per ticket.',
                'tickets.jsonl: one ticket per line, with its conversation and internal notes.',
                `Reason given: ${item.reason ?? ''}`,
              ]),
            );
            return { bytes: zip.finish(), count: built.count };
          }
        }
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 10 * 60 * 1000,
      },
    );
  }

  private async myWork(viewer: { id: number; role: UserRole }, cap: number) {
    const history = await this.workHistory.list(viewer, {
      page: 1,
      pageSize: cap,
    });
    const rows = history.items.map((row) => [
      row.ticketId,
      row.kind === 'SUBTASK'
        ? 'Subtask'
        : row.kind === 'FORMER'
          ? 'No longer assigned'
          : 'Work cycle',
      row.sequenceNumber,
      row.cycleType,
      row.outcome,
      row.activityAt,
      row.contributions.join('; '),
      row.subtaskTitle,
    ]);
    return {
      bytes: Buffer.from(
        csvDocument(
          [
            'Ticket',
            'Kind',
            'Cycle',
            'Cycle type',
            'Outcome',
            'When',
            'Your part',
            'Subtask',
          ],
          rows,
        ),
      ),
      count: new Set(history.items.map((row) => row.ticketId)).size,
    };
  }
}

export function exportLabel(kind: DataExportKind) {
  switch (kind) {
    case 'MY_DATA':
      return 'Download my data';
    case 'MY_WORK':
      return 'My work';
    case 'ALL_TICKETS':
      return 'All tickets';
    case 'PERSON_DATA':
      return "One person's data";
  }
}

function fileName(item: {
  id: number;
  kind: DataExportKind;
  format: DataExportFormat;
}) {
  const base = {
    MY_DATA: 'my-data',
    MY_WORK: 'my-work',
    ALL_TICKETS: 'tickets',
    PERSON_DATA: 'person-data',
  }[item.kind];
  return `${base}-${item.id}.${item.format === 'ZIP' ? 'zip' : 'csv'}`;
}
