import {
  IsIn,
  ValidateIf,
  IsOptional,
  IsInt,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ListQuery } from '../../common/list-query';
import { ticketSorts, type TicketSort } from '../ticket-list-order';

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
    'all',
  ])
  queue?: string;

  /** Filters, mainly for the all-tickets list. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  teamId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  assignedAgentId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  assignedManagerId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  requesterId?: number;

  /** Created on or after this day (YYYY-MM-DD, business time). */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  createdFrom?: string;

  /** Created on or before this day (YYYY-MM-DD, business time). */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  createdTo?: string;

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

  /**
   * overdue = past due now; due_soon = in the last quarter of its window;
   * due_today = due before the business day ends (and not paused).
   */
  @IsOptional()
  @IsIn(['overdue', 'due_soon', 'due_today'])
  sla?: string;

  /**
   * urgent = the deadline that matters now first, then priority (default on
   * support work queues); newest (default elsewhere), oldest, activity =
   * most recent activity first, quiet = longest without activity first,
   * priority = highest first.
   */
  @IsOptional()
  @IsIn(ticketSorts)
  sort?: TicketSort;

  /** true = active tickets with no activity for the configured number of days. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['true'])
  stale?: string;
}

export class ListSubtasksDto extends ListQuery {
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['true', 'false'])
  currentWork?: string;
}
