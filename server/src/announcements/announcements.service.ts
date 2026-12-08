import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor } from '../prisma/transactions';
import { recordAudit } from '../audit/audit';
import {
  CreateAnnouncementDto,
  UpdateAnnouncementDto,
} from './announcements.dto';

type Actor = { id: number; role: UserRole; sessionVersion?: number };
/** The banner shows at most this many at once, most serious first. */
export const ACTIVE_LIMIT = 3;
const LEVEL_ORDER = { OUTAGE: 0, WARNING: 1, INFO: 2 } as const;

const adminSelect = {
  id: true,
  message: true,
  level: true,
  startsAt: true,
  endsAt: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, displayName: true } },
  updatedBy: { select: { id: true, displayName: true } },
} satisfies Prisma.AnnouncementSelect;
type Row = Prisma.AnnouncementGetPayload<{ select: typeof adminSelect }>;

const activeWhere = (now: Date): Prisma.AnnouncementWhereInput => ({
  startsAt: { lte: now },
  OR: [{ endsAt: null }, { endsAt: { gt: now } }],
});

function window(dto: CreateAnnouncementDto, now: Date) {
  const startsAt = dto.startsAt ? new Date(dto.startsAt) : now;
  const endsAt = dto.endsAt ? new Date(dto.endsAt) : null;
  if (endsAt && endsAt <= startsAt)
    throw new BadRequestException('The end time must be after the start time.');
  if (endsAt && endsAt <= now)
    throw new BadRequestException('The end time must be in the future.');
  return { startsAt, endsAt };
}

@Injectable()
export class AnnouncementsService {
  constructor(private readonly prisma: PrismaService) {}

  /** What the banner shows: any signed-in user, no author names. */
  async active(now = new Date()) {
    const rows = await this.prisma.announcement.findMany({
      where: activeWhere(now),
      select: {
        id: true,
        message: true,
        level: true,
        startsAt: true,
        endsAt: true,
        updatedAt: true,
      },
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    return {
      announcements: rows
        .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level])
        .slice(0, ACTIVE_LIMIT),
    };
  }

  /** Current and scheduled ones first, then the 30 most recently ended. */
  async list(now = new Date()) {
    const [current, ended] = await Promise.all([
      this.prisma.announcement.findMany({
        where: { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        select: adminSelect,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        take: 100,
      }),
      this.prisma.announcement.findMany({
        where: { endsAt: { lte: now } },
        select: adminSelect,
        orderBy: [{ endsAt: 'desc' }, { id: 'desc' }],
        take: 30,
      }),
    ]);
    return {
      announcements: [...current, ...ended].map((row) => present(row, now)),
    };
  }

  async create(dto: CreateAnnouncementDto, actor: Actor) {
    const now = new Date();
    return this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actor);
      const row = await db.announcement.create({
        data: {
          message: dto.message,
          level: dto.level,
          ...window(dto, now),
          createdById: actor.id,
          updatedById: actor.id,
        },
        select: adminSelect,
      });
      await recordAudit(db, {
        action: 'announcement.created',
        entityType: 'Announcement',
        entityId: row.id,
        entityLabel: row.message.slice(0, 80),
        after: snapshot(row),
      });
      return present(row, now);
    });
  }

  async update(id: number, dto: UpdateAnnouncementDto, actor: Actor) {
    const now = new Date();
    return this.change(
      'announcement.updated',
      id,
      dto.expectedUpdatedAt,
      actor,
      (row) => {
        if (row.endsAt && row.endsAt <= now)
          throw new ConflictException('This announcement has ended.');
        return {
          message: dto.message,
          level: dto.level,
          ...window(
            { ...dto, startsAt: dto.startsAt ?? row.startsAt.toISOString() },
            now,
          ),
        };
      },
    );
  }

  /** Takes it down now (or cancels a scheduled one). */
  async end(id: number, expectedUpdatedAt: string, actor: Actor) {
    const now = new Date();
    return this.change(
      'announcement.ended',
      id,
      expectedUpdatedAt,
      actor,
      (row) => {
        if (row.endsAt && row.endsAt <= now)
          throw new ConflictException('This announcement has already ended.');
        return row.startsAt > now
          ? { startsAt: now, endsAt: now }
          : { endsAt: now };
      },
    );
  }

  private async change(
    action: string,
    id: number,
    expectedUpdatedAt: string,
    actor: Actor,
    data: (row: {
      startsAt: Date;
      endsAt: Date | null;
    }) => Prisma.AnnouncementUpdateInput,
  ) {
    return this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actor);
      const [row] = await db.$queryRaw<
        {
          message: string;
          level: string;
          startsAt: Date;
          endsAt: Date | null;
          updatedAt: Date;
        }[]
      >`SELECT "message", "level"::text AS "level", "startsAt", "endsAt", "updatedAt" FROM "Announcement" WHERE id = ${id} FOR UPDATE`;
      if (!row) throw new NotFoundException('Announcement not found');
      if (row.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime())
        throw new ConflictException(
          'Someone else changed this announcement. Reload to see the latest version.',
        );
      const updated = await db.announcement.update({
        where: { id },
        data: { ...data(row), updatedBy: { connect: { id: actor.id } } },
        select: adminSelect,
      });
      await recordAudit(db, {
        action,
        entityType: 'Announcement',
        entityId: id,
        entityLabel: updated.message.slice(0, 80),
        before: snapshot(row),
        after: snapshot(updated),
      });
      return present(updated, new Date());
    });
  }
}

function snapshot(row: {
  message: string;
  level: string;
  startsAt: Date;
  endsAt: Date | null;
}) {
  return {
    message: row.message,
    level: row.level,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
  };
}

function present(row: Row, now: Date) {
  return {
    ...row,
    state:
      row.endsAt && row.endsAt <= now
        ? 'ENDED'
        : row.startsAt > now
          ? 'SCHEDULED'
          : 'ACTIVE',
  } as const;
}
