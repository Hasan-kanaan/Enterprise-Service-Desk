import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { NameText } from '../../common/input/text-decorators';
import { IsId } from '../../common/input/ids';
import { TicketPriority, TicketStatus } from '../../../generated/prisma/client';
import { ticketSorts, type TicketSort } from '../ticket-list-order';

export const savedViewPages = ['unassigned', 'assigned', 'team'] as const;
export type SavedViewPage = (typeof savedViewPages)[number];
export const MAX_VIEWS_PER_PAGE = 20;

/** The work-list filters a view remembers; the same values the list accepts. */
export class SavedViewFiltersDto {
  @IsOptional()
  @IsBoolean()
  all?: boolean;

  @IsOptional()
  @IsBoolean()
  noAgent?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(8)
  @IsIn(Object.values(TicketStatus), { each: true })
  statuses?: TicketStatus[];

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(4)
  @IsIn(Object.values(TicketPriority), { each: true })
  priorities?: TicketPriority[];

  @IsOptional()
  @IsId()
  categoryId?: number;

  @IsOptional()
  @IsId()
  teamId?: number;

  @IsOptional()
  @IsIn(['overdue', 'due_soon', 'due_today'])
  sla?: string;

  @IsOptional()
  @IsIn(['low', 'neutral', 'high', 'unrated'])
  rating?: string;

  @IsOptional()
  @IsBoolean()
  stale?: boolean;

  @IsOptional()
  @IsIn(ticketSorts)
  sort?: TicketSort;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class SavedViewListDto {
  @IsIn(savedViewPages)
  page!: SavedViewPage;
}

export class CreateSavedViewDto {
  @IsIn(savedViewPages)
  page!: SavedViewPage;

  @NameText(60)
  name!: string;

  @IsObject()
  @ValidateNested()
  @Type(() => SavedViewFiltersDto)
  filters!: SavedViewFiltersDto;
}

export class UpdateSavedViewDto {
  @IsOptional()
  @NameText(60)
  name?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => SavedViewFiltersDto)
  filters?: SavedViewFiltersDto;
}
