import { applyDecorators, BadRequestException } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ListQuery, listWindow } from './list-query';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
/** Far past any real list; keeps skip a safe number. */
const MAX_PAGE = 1_000_000;

const PageNumber = () =>
  applyDecorators(
    IsOptional(),
    Type(() => Number),
    IsInt(),
    Min(1),
    Max(MAX_PAGE),
  );
const PageSize = () =>
  applyDecorators(
    IsOptional(),
    Type(() => Number),
    IsInt(),
    Min(1),
    Max(MAX_PAGE_SIZE),
  );

export class PageNumbers {
  @PageNumber()
  page?: number;

  @PageSize()
  pageSize?: number;
}

export class NumberedListQuery extends ListQuery {
  @PageNumber()
  page?: number;

  @PageSize()
  pageSize?: number;
}

/**
 * The shared numbered-pagination request: page (from 1) and pageSize (at
 * most 100, default 20), plus the optional search every list takes.
 */
export class PageQuery extends PageNumbers {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  search?: string;
}

/** The shared numbered-pagination response. */
export type Paged<T> = {
  items: T[];
  /** Rows matching the same filters as the page, across all pages. */
  total: number;
  page: number;
  pageSize: number;
};

/**
 * Checks the request again (services are also called without the HTTP
 * pipe) and returns where the page starts. A page past the end is not an
 * error: it comes back empty, with the real total.
 */
export function pageWindow(query: PageQuery = {}) {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE)
    throw new BadRequestException('Page must be a whole number from 1');
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE)
    throw new BadRequestException(
      `Page size must be between 1 and ${MAX_PAGE_SIZE}`,
    );
  // Same search checks and LIKE escaping as the cursor lists.
  const { search } = listWindow({ search: query.search });
  return {
    page,
    pageSize,
    skip: (page - 1) * pageSize,
    take: pageSize,
    search,
  };
}

export function paged<T>(
  items: T[],
  total: number,
  window: { page: number; pageSize: number },
): Paged<T> {
  return { items, total, page: window.page, pageSize: window.pageSize };
}
