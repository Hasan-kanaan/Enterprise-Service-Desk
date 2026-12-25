import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { NameText } from '../../common/input/text-decorators';
import { IsId } from '../../common/input/ids';
import { SubtaskStatus } from '../../../generated/prisma/client';

export class UpdateSubtaskDto {
  @ValidateIf((_object, value) => value !== undefined)
  @NameText(200)
  title?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  description?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(SubtaskStatus)
  status?: SubtaskStatus;

  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reopenReason?: string;

  @IsOptional()
  @IsId()
  assignedTeamId?: number | null;

  @IsOptional()
  @IsId()
  assignedAgentId?: number | null;
}
