import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TicketRoutingStrategy,
  UserRole,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  operationalStatuses,
  requireActiveActor,
  serializable,
} from '../prisma/transactions';
import { recordAudit } from '../audit/audit';

type Actor = { id: number; role: UserRole; sessionVersion?: number };
type Database = Prisma.TransactionClient;

/**
 * What routing is before an administrator first saves it: the column
 * defaults of the singleton row. The row itself may be missing (a database
 * emptied after its migrations ran); that is "never configured", not an error.
 */
const unconfigured = {
  enabled: false,
  strategy: TicketRoutingStrategy.EQUAL_ROUND_ROBIN,
} as const;

@Injectable()
export class TicketRoutingService {
  constructor(private readonly prisma: PrismaService) {}

  async configuration(actor: Actor) {
    this.assertAdministrator(actor);
    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, actor);
      const configuration = await this.readConfiguration(db);
      const [categories, specialties] = await Promise.all([
        db.ticketCategory.findMany({
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            archivedAt: true,
            specialties: {
              orderBy: { specialty: { name: 'asc' } },
              select: {
                specialty: {
                  select: { id: true, name: true, archivedAt: true },
                },
              },
            },
          },
        }),
        db.specialty.findMany({
          orderBy: { name: 'asc' },
          select: { id: true, name: true, archivedAt: true },
        }),
      ]);
      return {
        enabled: configuration?.enabled ?? unconfigured.enabled,
        strategy: configuration?.strategy ?? unconfigured.strategy,
        categories: categories.map(({ specialties: links, ...category }) => ({
          ...category,
          specialties: links.map(({ specialty }) => specialty),
        })),
        specialties,
      };
    });
  }

  async updateConfiguration(
    actor: Actor,
    change: { enabled: boolean; strategy: TicketRoutingStrategy },
  ) {
    this.assertAdministrator(actor);
    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, actor);
      await this.lockConfiguration(db);
      const before = await db.ticketRoutingConfiguration.findUnique({
        where: { id: 1 },
        select: { enabled: true, strategy: true },
      });
      // The first save stores the row if it was never there.
      const data = { enabled: change.enabled, strategy: change.strategy };
      const after = await db.ticketRoutingConfiguration.upsert({
        where: { id: 1 },
        create: { id: 1, ...data },
        update: data,
        select: { enabled: true, strategy: true },
      });
      await recordAudit(db, {
        action: 'routing.updated',
        entityType: 'Routing',
        entityLabel: 'Automatic team assignment',
        before,
        after,
      });
      return after;
    });
  }

  async updateCategorySpecialties(
    actor: Actor,
    categoryId: number,
    specialtyIds: number[],
  ) {
    this.assertAdministrator(actor);
    if (new Set(specialtyIds).size !== specialtyIds.length)
      throw new BadRequestException('Specialty IDs must be unique');

    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, actor);
      await db.$queryRaw`SELECT id FROM "TicketCategory" WHERE id = ${categoryId} FOR UPDATE`;
      const category = await db.ticketCategory.findUnique({
        where: { id: categoryId },
        select: { id: true, name: true, archivedAt: true },
      });
      if (!category) throw new NotFoundException('Ticket category not found');
      if (category.archivedAt)
        throw new ConflictException(
          'Reactivate the category before changing its specialty mappings',
        );

      const ids = [...specialtyIds].sort((a, b) => a - b);
      if (ids.length) {
        await db.$queryRaw(
          Prisma.sql`SELECT id FROM "Specialty" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE`,
        );
        const records = await db.specialty.findMany({
          where: { id: { in: ids } },
          select: { id: true, archivedAt: true },
        });
        if (records.length !== ids.length)
          throw new NotFoundException('One or more specialties were not found');
        if (records.some(({ archivedAt }) => archivedAt !== null))
          throw new ConflictException(
            'Archived specialties cannot be added to category mappings',
          );
      }

      const existing = await db.ticketCategorySpecialty.findMany({
        where: {
          categoryId,
          specialty: { archivedAt: null },
        },
        select: { specialtyId: true },
      });
      const desired = new Set(ids);
      const removedIds = existing
        .map(({ specialtyId }) => specialtyId)
        .filter((id) => !desired.has(id));
      if (removedIds.length)
        await db.ticketCategorySpecialty.deleteMany({
          where: { categoryId, specialtyId: { in: removedIds } },
        });
      if (ids.length)
        await db.ticketCategorySpecialty.createMany({
          data: ids.map((specialtyId) => ({ categoryId, specialtyId })),
          skipDuplicates: true,
        });
      const named = await db.specialty.findMany({
        where: {
          id: { in: [...ids, ...existing.map((row) => row.specialtyId)] },
        },
        select: { id: true, name: true },
      });
      const nameOf = (id: number) =>
        named.find((row) => row.id === id)?.name ?? `#${id}`;
      await recordAudit(db, {
        action: 'routing.category_specialties_changed',
        entityType: 'Category',
        entityId: categoryId,
        entityLabel: category.name,
        before: {
          specialties: existing.map((row) => nameOf(row.specialtyId)).sort(),
        },
        after: { specialties: ids.map(nameOf).sort() },
      });
      return { message: 'Category specialty mappings updated' };
    });
  }

  async waitForTurn(db: Database) {
    await db.$executeRaw`LOCK TABLE "TicketRoutingConfiguration" IN SHARE UPDATE EXCLUSIVE MODE`;
  }

  async assignTeam(
    db: Database,
    categoryId: number,
    affectedRegionIds: number[] = [],
  ): Promise<number | null> {
    // Never configured is the same as switched off.
    const initial = await this.readConfiguration(db);
    if (!initial?.enabled) return null;

    await this.lockConfiguration(db);
    const configuration = await this.readConfiguration(db);
    if (!configuration?.enabled) return null;

    const eligible = (coverage: Prisma.TeamWhereInput) => ({
      where: { ...coverage, ...this.handlesCategory(categoryId) },
      orderBy: { id: 'asc' as const },
      select: { id: true },
    });
    const regional = affectedRegionIds.length
      ? await db.team.findMany(
          eligible({ scope: 'REGION', regionId: { in: affectedRegionIds } }),
        )
      : [];
    const teams = regional.length
      ? regional
      : await db.team.findMany(eligible({ scope: 'GLOBAL' }));
    if (!teams.length) return null;

    let candidates = teams;
    if (configuration.strategy === TicketRoutingStrategy.LEAST_ACTIVE_TICKETS) {
      const counts = await db.ticket.groupBy({
        by: ['assignedTeamId'],
        where: {
          assignedTeamId: { in: teams.map(({ id }) => id) },
          status: { in: [...operationalStatuses] },
          mergedIntoId: null,
        },
        _count: { _all: true },
      });
      const workloads = new Map(
        counts.map(({ assignedTeamId, _count }) => [
          assignedTeamId!,
          _count._all,
        ]),
      );
      const lowest = Math.min(...teams.map(({ id }) => workloads.get(id) ?? 0));
      candidates = teams.filter(
        ({ id }) => (workloads.get(id) ?? 0) === lowest,
      );
    }

    const turns = await db.ticketRoutingTurn.findMany({
      select: { teamId: true, turn: true },
    });
    const turnOf = (id: number) =>
      turns.find(({ teamId }) => teamId === id)?.turn ?? 0n;
    const longestWait = candidates.reduce(
      (lowest, { id }) => (turnOf(id) < lowest ? turnOf(id) : lowest),
      turnOf(candidates[0].id),
    );
    candidates = candidates.filter(({ id }) => turnOf(id) === longestWait);
    const selected =
      candidates.find(
        ({ id }) =>
          configuration.lastAssignedTeamId !== null &&
          id > configuration.lastAssignedTeamId,
      ) ?? candidates[0];
    const turn =
      turns.reduce((last, row) => (row.turn > last ? row.turn : last), 0n) + 1n;
    await db.ticketRoutingTurn.upsert({
      where: { teamId: selected.id },
      create: { teamId: selected.id, turn },
      update: { turn },
    });
    await db.ticketRoutingConfiguration.update({
      where: { id: 1 },
      data: { lastAssignedTeamId: selected.id },
    });
    return selected.id;
  }

  async teamAfterCategoryChange(
    db: Database,
    currentTeamId: number | null,
    categoryId: number,
    affectedRegionIds: number[],
  ): Promise<number | null> {
    if (currentTeamId !== null) {
      const current = await db.team.findFirst({
        where: { id: currentTeamId, ...this.handlesCategory(categoryId) },
        select: { id: true },
      });
      if (current) return currentTeamId;
    }
    return (
      (await this.assignTeam(db, categoryId, affectedRegionIds)) ??
      currentTeamId
    );
  }

  private handlesCategory(categoryId: number) {
    return {
      archivedAt: null,
      specialties: {
        some: {
          specialty: {
            archivedAt: null,
            categories: { some: { categoryId } },
          },
        },
      },
    } satisfies Prisma.TeamWhereInput;
  }

  /** Routing rules belong with categories, specialties and teams: admins. */
  private assertAdministrator(actor: Actor) {
    if (actor.role !== UserRole.SUPER_ADMIN && actor.role !== UserRole.ADMIN)
      throw new ForbiddenException('Administrator access required');
  }

  private async lockConfiguration(db: Database) {
    await db.$queryRaw`SELECT id FROM "TicketRoutingConfiguration" WHERE id = 1 FOR UPDATE`;
  }

  /** The saved configuration, or null if routing was never configured. */
  private readConfiguration(db: Database) {
    return db.ticketRoutingConfiguration.findUnique({ where: { id: 1 } });
  }
}
