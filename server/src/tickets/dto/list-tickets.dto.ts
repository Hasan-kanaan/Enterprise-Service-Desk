import { IsIn, ValidateIf, IsOptional, IsInt, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ListQuery } from '../../common/list-query';

export class ListTicketsDto extends ListQuery {
  @IsOptional()
  @IsIn([
    'requests',
    'watching',
    'intake',
    'mine',
    'primary',
    'collaboration',
    'team',
  ])
  queue?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  categoryId?: number;
  @IsOptional()
  statuses?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['true', 'false'])
  active?: string;

  /** low = 1–2 stars, neutral = 3, high = 4–5, unrated = resolved without a rating. */
  @IsOptional()
  @IsIn(['low', 'neutral', 'high', 'unrated'])
  rating?: string;

  /** Comma-separated priorities, e.g. HIGH,CRITICAL. */
  @IsOptional()
  priorities?: string;

  /** overdue = past due now; due_soon = in the last quarter of its window. */
  @IsOptional()
  @IsIn(['overdue', 'due_soon'])
  sla?: string;
}

export class ListSubtasksDto extends ListQuery {
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['true', 'false'])
  currentWork?: string;
}
