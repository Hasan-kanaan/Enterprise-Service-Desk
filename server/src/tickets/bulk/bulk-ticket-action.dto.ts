import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { TicketPriority, TicketStatus } from '../../../generated/prisma/client';

export const MAX_BULK_TICKETS = 50;

export class BulkTicketRefDto {
  @IsInt()
  @Min(1)
  id!: number;

  /** The version shown in the list; a ticket changed since then is skipped. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsISO8601({ strict: true })
  expectedUpdatedAt?: string;
}

export class BulkTicketActionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BULK_TICKETS)
  @ValidateNested({ each: true })
  @Type(() => BulkTicketRefDto)
  tickets!: BulkTicketRefDto[];

  @IsIn(['status', 'priority', 'reassign'])
  action!: 'status' | 'priority' | 'reassign';

  @ValidateIf((dto: BulkTicketActionDto) => dto.action === 'status')
  @IsEnum(TicketStatus)
  status?: TicketStatus;

  /** Required when resolving; the same summary goes on every ticket. */
  @ValidateIf(
    (dto: BulkTicketActionDto, value) =>
      dto.action === 'status' && value !== undefined,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  resolutionSummary?: string;

  @ValidateIf((dto: BulkTicketActionDto) => dto.action === 'priority')
  @IsEnum(TicketPriority)
  priority?: TicketPriority;

  /** Reassign: a new team (managers only); omitted keeps each ticket's team. */
  @ValidateIf(
    (dto: BulkTicketActionDto, value) =>
      dto.action === 'reassign' && value !== undefined,
  )
  @IsInt()
  @Min(1)
  teamId?: number;

  /** Reassign: the new agent, or null to leave the tickets with the team. */
  @ValidateIf((dto: BulkTicketActionDto) => dto.action === 'reassign')
  @IsOptional()
  @IsInt()
  @Min(1)
  agentId?: number | null;
}
