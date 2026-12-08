import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ListQuery } from '../common/list-query';
import { AUDIT_ENTITY_TYPES } from './audit';

export class ListAuditEventsDto extends ListQuery {
  /** Who did it, or whose account it was (matches names). */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  person?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  actorId?: number;

  /** An exact action ("account.role_changed") or a group ("team"). */
  @IsOptional()
  @Matches(/^[a-z_]{2,40}(\.[a-z_]{2,40})?$/)
  action?: string;

  @IsOptional()
  @IsIn(AUDIT_ENTITY_TYPES)
  entityType?: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9-]{1,64}$/)
  entityId?: string;

  @IsOptional()
  @IsIn(['BUSINESS', 'SECURITY', 'TECHNICAL'])
  scope?: 'BUSINESS' | 'SECURITY' | 'TECHNICAL';

  /** Inclusive day or instant, ISO 8601. */
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}
