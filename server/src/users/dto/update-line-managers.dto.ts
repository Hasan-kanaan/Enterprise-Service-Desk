import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, ValidateIf } from 'class-validator';
import { IsId, IsIdArray } from '../../common/input/ids';

export const MAX_SECONDARY_LINE_MANAGERS = 5;

/** The whole set of someone's line managers; it replaces what is stored. */
export class UpdateLineManagersDto {
  /** null clears the primary line manager. */
  @ValidateIf((_, value) => value !== null)
  @Type(() => Number)
  @IsId()
  primaryId!: number | null;

  @ArrayMaxSize(MAX_SECONDARY_LINE_MANAGERS)
  @ArrayUnique()
  @Type(() => Number)
  @IsIdArray()
  secondaryIds!: number[];
}
