import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  Min,
  ValidateIf,
} from 'class-validator';

export const MAX_SECONDARY_LINE_MANAGERS = 5;

/** The whole set of someone's line managers; it replaces what is stored. */
export class UpdateLineManagersDto {
  /** null clears the primary line manager. */
  @ValidateIf((_, value) => value !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  primaryId!: number | null;

  @IsArray()
  @ArrayMaxSize(MAX_SECONDARY_LINE_MANAGERS)
  @ArrayUnique()
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  secondaryIds!: number[];
}
