import { Transform } from 'class-transformer';
import {
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { IsId } from '../../common/input/ids';

export class AssignTicketDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsISO8601({ strict: true })
  expectedUpdatedAt?: string;

  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsId()
  expectedTeamId?: number | null;

  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsId()
  expectedAgentId?: number | null;

  @IsOptional()
  @IsId()
  teamId?: number | null;

  @IsOptional()
  @IsId()
  agentId?: number | null;

  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1, { message: 'Say why you are changing the team of this ticket' })
  @MaxLength(2000)
  reason?: string;
}
