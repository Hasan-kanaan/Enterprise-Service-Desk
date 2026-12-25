import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { findNameClash } from '../../common/input/name-clash';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  MAX_VIEWS_PER_PAGE,
  type CreateSavedViewDto,
  type SavedViewFiltersDto,
  type SavedViewPage,
  type UpdateSavedViewDto,
} from './saved-ticket-views.dto';

const select = {
  id: true,
  page: true,
  name: true,
  filters: true,
  updatedAt: true,
} as const;

/** Keeps only the known keys, so stored views never carry stray input. */
function cleanFilters(filters: SavedViewFiltersDto): Prisma.InputJsonObject {
  const clean: Record<string, Prisma.InputJsonValue> = {};
  for (const key of [
    'all',
    'noAgent',
    'statuses',
    'priorities',
    'categoryId',
    'teamId',
    'sla',
    'rating',
    'stale',
    'sort',
    'search',
  ] as const) {
    const value = filters[key];
    if (value !== undefined && value !== null) clean[key] = value;
  }
  return clean;
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

/** A person's own named filter sets for the work pages. Nobody else sees them. */
@Injectable()
export class SavedTicketViewsService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: number, page: SavedViewPage) {
    return this.prisma.savedTicketView.findMany({
      where: { userId, page },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select,
    });
  }

  async create(userId: number, dto: CreateSavedViewDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Give the view a name.');
    return this.prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const views = await db.savedTicketView.findMany({
        where: { userId, page: dto.page },
        select: { id: true, name: true },
      });
      if (views.length >= MAX_VIEWS_PER_PAGE)
        throw new ConflictException(
          `You can save up to ${MAX_VIEWS_PER_PAGE} views per page. Delete one first.`,
        );
      if (findNameClash(views, name, { caseSensitive: true }))
        throw new ConflictException('You already have a view with this name.');
      try {
        return await db.savedTicketView.create({
          data: {
            userId,
            page: dto.page,
            name,
            filters: cleanFilters(dto.filters),
          },
          select,
        });
      } catch (error) {
        if (isUniqueViolation(error))
          throw new ConflictException(
            'You already have a view with this name.',
          );
        throw error;
      }
    });
  }

  async update(userId: number, id: number, dto: UpdateSavedViewDto) {
    const name = dto.name?.trim();
    if (dto.name !== undefined && !name)
      throw new BadRequestException('Give the view a name.');
    const existing = await this.prisma.savedTicketView.findFirst({
      where: { id, userId },
      select: { id: true, page: true },
    });
    if (!existing) throw new NotFoundException('View not found');
    if (
      name &&
      findNameClash(
        await this.prisma.savedTicketView.findMany({
          where: { userId, page: existing.page },
          select: { id: true, name: true },
        }),
        name,
        { exceptId: id, caseSensitive: true },
      )
    )
      throw new ConflictException('You already have a view with this name.');
    try {
      return await this.prisma.savedTicketView.update({
        where: { id },
        data: {
          ...(name ? { name } : {}),
          ...(dto.filters ? { filters: cleanFilters(dto.filters) } : {}),
        },
        select,
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException('You already have a view with this name.');
      throw error;
    }
  }

  async remove(userId: number, id: number) {
    const { count } = await this.prisma.savedTicketView.deleteMany({
      where: { id, userId },
    });
    if (!count) throw new NotFoundException('View not found');
    return { id };
  }
}
