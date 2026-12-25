import {
  ArrayUnique,
  IsBoolean,
  IsObject,
  ValidateIf,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { NameText } from '../../common/input/text-decorators';
import { IsId, IsIdArray } from '../../common/input/ids';

/** Same limit as the description box in the client. */
export const TICKET_DESCRIPTION_MAX = 4000;
export const TICKET_DESCRIPTION_TEXT = /[\p{L}\p{N}]/u;
export const TICKET_DESCRIPTION_MESSAGE =
  'Describe the issue in words: the description needs a letter or digit.';

export class CreateTicketDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  clientRequestId!: string;

  @NameText(200)
  title!: string;

  @IsString()
  @Matches(TICKET_DESCRIPTION_TEXT, { message: TICKET_DESCRIPTION_MESSAGE })
  @MaxLength(TICKET_DESCRIPTION_MAX)
  description!: string;

  @IsId()
  categoryId!: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  allRegions?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  allDepartments?: boolean;

  @IsIdArray()
  affectedRegionIds!: number[];

  @IsIdArray()
  affectedDepartmentIds!: number[];

  @ValidateIf((_object, value) => value !== undefined)
  @IsIdArray()
  @ArrayUnique()
  tagIds?: number[];

  /** The form version the requester was shown; null when the category has no form. */
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsId()
  formVersionId?: number | null;

  /** Answers keyed by question; validated against the form on the server. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  formAnswers?: Record<string, unknown>;
}
