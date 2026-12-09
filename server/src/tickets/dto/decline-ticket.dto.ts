import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsISO8601,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { DeclineCategory } from '../../../generated/prisma/client';

export class DeclineTicketDto {
  @IsEnum(DeclineCategory)
  category!: DeclineCategory;

  /** Shown to the requester. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  reason!: string;

  /** The ticket version the decision was made against; stale saves get 409. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsISO8601({ strict: true })
  expectedUpdatedAt?: string;
}
