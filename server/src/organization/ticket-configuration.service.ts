import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor, serializable } from '../prisma/transactions';
import {
  FORM_LIMITS,
  normalizeFields,
  storedFields,
} from '../tickets/category-forms';
export type ConfigurationKind = 'categories' | 'tags';
type Actor = { id: number; role: UserRole; sessionVersion?: number };
const select = { id: true, name: true, archivedAt: true } as const;
@Injectable()
export class TicketConfigurationService {
  constructor(private readonly prisma: PrismaService) {}
  async list(kind: ConfigurationKind) {
    const args = { select, orderBy: { name: 'asc' as const } };
    if (kind === 'tags') return this.prisma.ticketTag.findMany(args);
    const categories = await this.prisma.ticketCategory.findMany({
      ...args,
      select: {
        ...select,
        hint: true,
        formVersions: {
          orderBy: { version: 'desc' },
          take: 1,
          select: { id: true, version: true, fields: true, createdAt: true },
        },
      },
    });
    return categories.map(({ formVersions, ...category }) => ({
      ...category,
      form: formVersions[0]
        ? { ...formVersions[0], fields: storedFields(formVersions[0].fields) }
        : null,
    }));
  }

  /**
   * Saves a category's hint and form. Changed questions add a new form
   * version; tickets keep the version they were submitted with.
   */
  async saveForm(
    id: number,
    change: { hint?: string | null; fields: unknown[] },
    actor: Actor,
  ) {
    if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN')
      throw new ForbiddenException('Configuration administration required');
    const fields = normalizeFields(change.fields);
    const hint =
      change.hint === undefined ? undefined : change.hint?.trim() || null;
    if (hint && hint.length > FORM_LIMITS.hint)
      throw new BadRequestException('Hint is too long');
    await serializable(this.prisma, async (db) => {
      await requireActiveActor(db, actor);
      await db.$queryRaw`SELECT id FROM "TicketCategory" WHERE id = ${id} FOR UPDATE`;
      const category = await db.ticketCategory.findUnique({
        where: { id },
        select: {
          id: true,
          formVersions: {
            orderBy: { version: 'desc' },
            take: 1,
            select: { version: true, fields: true },
          },
        },
      });
      if (!category)
        throw new NotFoundException('Configuration record not found');
      if (hint !== undefined)
        await db.ticketCategory.update({ where: { id }, data: { hint } });
      const latest = category.formVersions[0];
      const unchanged = latest
        ? // Stored JSON comes back with its keys reordered: compare normalized.
          JSON.stringify(normalizeFields(storedFields(latest.fields))) ===
          JSON.stringify(fields)
        : fields.length === 0;
      if (!unchanged)
        await db.categoryFormVersion.create({
          data: {
            categoryId: id,
            version: (latest?.version ?? 0) + 1,
            fields: fields,
            createdById: actor.id,
          },
        });
    });
    return (await this.list('categories')).find((c) => c.id === id);
  }
  async write(
    kind: ConfigurationKind,
    id: number | null,
    change: { name: string } | { archived: boolean },
    actor: Actor,
  ) {
    if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN')
      throw new ForbiddenException('Configuration administration required');
    try {
      return await serializable(this.prisma, async (db) => {
        await requireActiveActor(db, actor);
        const data: { name?: string; archivedAt?: Date | null } = {};
        if ('name' in change) {
          data.name = change.name.trim();
          if (!data.name || data.name.length > 100)
            throw new BadRequestException('Invalid configuration name');
        }
        if (id === null) {
          if (!data.name) throw new BadRequestException('Name required');
          const args = { data: { name: data.name }, select };
          return kind === 'categories'
            ? db.ticketCategory.create(args)
            : db.ticketTag.create(args);
        }
        const table = kind === 'categories' ? 'TicketCategory' : 'TicketTag';
        await db.$queryRaw(
          Prisma.sql`SELECT id FROM ${Prisma.raw('"' + table + '"')} WHERE id = ${id} FOR UPDATE`,
        );
        const record =
          kind === 'categories'
            ? await db.ticketCategory.findUnique({ where: { id }, select })
            : await db.ticketTag.findUnique({ where: { id }, select });
        if (!record)
          throw new NotFoundException('Configuration record not found');
        if ('archived' in change)
          data.archivedAt = change.archived
            ? (record.archivedAt ?? new Date())
            : null;
        const args = { where: { id }, data, select };
        return kind === 'categories'
          ? db.ticketCategory.update(args)
          : db.ticketTag.update(args);
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(
          'This name is already reserved, including archived records',
        );
      throw error;
    }
  }
}
