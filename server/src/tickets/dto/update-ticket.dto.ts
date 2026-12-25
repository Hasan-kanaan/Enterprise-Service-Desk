import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsBoolean,
  IsObject,
  IsEnum,
  ValidateIf,
  ValidateNested,
  IsString,
  IsISO8601,
} from 'class-validator';
import { NameText } from '../../common/input/text-decorators';
import { IsId, IsIdArray } from '../../common/input/ids';
import { TicketPriority } from '../../../generated/prisma/client';

const whenSent = () =>
  ValidateIf((_object, value: unknown) => value !== undefined);

export class TicketEditBaseDto {
  @whenSent()
  @IsString()
  title?: string;

  @whenSent()
  @IsString()
  description?: string;

  @whenSent()
  @IsId()
  categoryId?: number;

  @whenSent()
  @IsEnum(TicketPriority)
  priority?: TicketPriority;

  @whenSent()
  @IsBoolean()
  allRegions?: boolean;

  @whenSent()
  @IsBoolean()
  allDepartments?: boolean;

  @whenSent()
  @IsIdArray()
  affectedRegionIds?: number[];

  @whenSent()
  @IsIdArray()
  affectedDepartmentIds?: number[];

  @whenSent()
  @IsIdArray()
  tagIds?: number[];

  @whenSent()
  @IsObject()
  formAnswers?: Record<string, unknown>;
}

export class UpdateTicketDto {
  @whenSent()
  @IsObject()
  @ValidateNested()
  @Type(() => TicketEditBaseDto)
  base?: TicketEditBaseDto;

  @ValidateIf((_object, value) => value !== undefined)
  @IsISO8601({ strict: true })
  expectedUpdatedAt?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @NameText(200)
  title?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  description?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsId()
  categoryId?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(TicketPriority)
  priority?: TicketPriority;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  allRegions?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  allDepartments?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIdArray()
  affectedRegionIds?: number[];

  @ValidateIf((_object, value) => value !== undefined)
  @IsIdArray()
  affectedDepartmentIds?: number[];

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
