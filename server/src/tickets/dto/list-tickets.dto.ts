import { IsIn, ValidateIf, IsOptional, Matches } from 'class-validator';
import { IsId } from '../../common/input/ids';
import { Type } from 'class-transformer';
import { NumberedListQuery, PageQuery } from '../../common/pagination';
import { ticketSorts, type TicketSort } from '../ticket-list-order';

export class ListTicketsDto extends PageQuery {
  @IsOptional()
  @IsIn(['requests', 'watching', 'unassigned', 'assigned', 'team', 'all'])
  queue?: string;

  /** Filters, mainly for the all-tickets list. */
  @IsOptional()
  @Type(() => Number)
  @IsId()
  teamId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsId()
  assignedAgentId?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['true'])
  noAgent?: string;

  @IsOptional()
  @Type(() => Number)
  @IsId()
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
  @IsId()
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

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['true'])
  needsReply?: string;
}

export class ListSubtasksDto extends NumberedListQuery {
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['true', 'false'])
  currentWork?: string;
}
