import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsId } from '../common/input/ids';
import { ListTicketsDto } from '../tickets/dto/list-tickets.dto';
import {
  ASSISTANT_MAXIMUM_DAYS,
  RETENTION_MAXIMUM_DAYS,
} from './retention-settings';

/** Periods in days; null switches deletion or automatic erasure off. */
export class RetentionSettingsDto {
  @IsOptional()
  @IsInt()
  @Min(365)
  @Max(RETENTION_MAXIMUM_DAYS)
  anonymizeAfterDays?: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(366)
  @Max(RETENTION_MAXIMUM_DAYS)
  deleteAnonymizedAfterDays?: number | null;

  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(RETENTION_MAXIMUM_DAYS)
  attachmentDays?: number;

  @IsOptional()
  @IsInt()
  @Min(365)
  @Max(RETENTION_MAXIMUM_DAYS)
  auditSecurityDays?: number;

  @IsOptional()
  @IsInt()
  @Min(365)
  @Max(RETENTION_MAXIMUM_DAYS)
  auditBusinessDays?: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(365)
  @Max(RETENTION_MAXIMUM_DAYS)
  autoEraseInactiveAfterDays?: number | null;

  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(ASSISTANT_MAXIMUM_DAYS)
  assistantConversationDays?: number;
}

export class PlaceLegalHoldDto {
  @IsOptional()
  @IsId()
  ticketId?: number;

  @IsOptional()
  @IsId()
  userId?: number;

  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}

export class ReleaseLegalHoldDto {
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}

export class EraseUserDto {
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;

  /** A fresh code from the super admin's authenticator app. */
  @IsString()
  @Length(6, 20)
  code!: string;

  /** The person's name, typed in to confirm. */
  @IsString()
  @MaxLength(100)
  confirmName!: string;
}

/** The list filters an all-tickets export uses (paging does not apply). */
export class ExportFiltersDto extends ListTicketsDto {}

export class RequestExportDto {
  @IsIn(['MY_DATA', 'MY_WORK', 'ALL_TICKETS', 'PERSON_DATA'])
  kind!: 'MY_DATA' | 'MY_WORK' | 'ALL_TICKETS' | 'PERSON_DATA';

  @IsOptional()
  @IsIn(['CSV', 'ZIP'])
  format?: 'CSV' | 'ZIP';

  @IsOptional()
  @ValidateNested()
  @Type(() => ExportFiltersDto)
  filters?: ExportFiltersDto;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @IsOptional()
  @IsId()
  subjectUserId?: number;
}
