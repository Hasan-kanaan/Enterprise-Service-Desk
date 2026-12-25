import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsId } from '../../common/input/ids';
import { TicketPriority, TicketStatus } from '../../../generated/prisma/client';

export const MAX_BULK_TICKETS = 50;

export class BulkTicketRefDto {
  @IsId()
  id!: number;

  /** The version shown in the list; a ticket changed since then is skipped. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsISO8601({ strict: true })
  expectedUpdatedAt?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(TicketStatus)
  expectedStatus?: TicketStatus;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(TicketPriority)
  expectedPriority?: TicketPriority;

  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsId()
  expectedTeamId?: number | null;

  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsId()
  expectedAgentId?: number | null;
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

  @ValidateIf(
    (dto: BulkTicketActionDto, value) =>
      dto.action === 'status' && value !== undefined,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  message?: string;

  @ValidateIf((dto: BulkTicketActionDto) => dto.action === 'priority')
  @IsEnum(TicketPriority)
  priority?: TicketPriority;

  /** Reassign: a new team; omitted keeps each ticket's team. */
  @ValidateIf(
    (dto: BulkTicketActionDto, value) =>
      dto.action === 'reassign' && value !== undefined,
  )
  @IsId()
  teamId?: number;

  /** Reassign: the new agent, or null to leave the tickets with the team. */
  @ValidateIf((dto: BulkTicketActionDto) => dto.action === 'reassign')
  @IsOptional()
  @IsId()
  agentId?: number | null;

  @ValidateIf(
    (dto: BulkTicketActionDto, value) =>
      dto.action === 'reassign' && value !== undefined,
  )
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1, { message: 'Say why you are changing the team' })
  @MaxLength(2000)
  reason?: string;
}
