import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { TicketPriority, TicketStatus } from '../../../generated/prisma/client';
import { ticketSorts, type TicketSort } from '../ticket-list-order';

export const savedViewPages = ['intake', 'mine', 'team'] as const;
export type SavedViewPage = (typeof savedViewPages)[number];
export const MAX_VIEWS_PER_PAGE = 20;

/** The work-list filters a view remembers; the same values the list accepts. */
export class SavedViewFiltersDto {
  @IsOptional()
  @IsBoolean()
  all?: boolean;

  @IsOptional()
  @IsIn(['primary', 'collaboration'])
  queue?: string;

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
  @IsInt()
  @Min(1)
  categoryId?: number;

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
}

export class SavedViewListDto {
  @IsIn(savedViewPages)
  page!: SavedViewPage;
}

export class CreateSavedViewDto {
  @IsIn(savedViewPages)
  page!: SavedViewPage;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  @IsObject()
  @ValidateNested()
  @Type(() => SavedViewFiltersDto)
  filters!: SavedViewFiltersDto;
}

export class UpdateSavedViewDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => SavedViewFiltersDto)
  filters?: SavedViewFiltersDto;
}
