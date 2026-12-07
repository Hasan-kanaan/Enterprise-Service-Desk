import {
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { TicketStatus } from '../../../generated/prisma/client';

export class UpdateTicketStatusDto {
  @IsEnum(TicketStatus)
  status!: TicketStatus;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  resolutionSummary?: string;

  /** The ticket version the change was made against; stale saves get 409. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsISO8601({ strict: true })
  expectedUpdatedAt?: string;

  /** When resolving an incident: also resolve its affected open tickets. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  resolveLinked?: boolean;
}
