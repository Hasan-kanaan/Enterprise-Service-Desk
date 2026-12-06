import {
  IsArray,
  ArrayUnique,
  IsBoolean,
  IsObject,
  IsInt,
  ValidateIf,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateTicketDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  clientRequestId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsString()
  description!: string;

  @IsInt()
  @Min(1)
  categoryId!: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  allRegions?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  allDepartments?: boolean;

  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  affectedRegionIds!: number[];

  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  affectedDepartmentIds!: number[];

  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @ArrayUnique()
  tagIds?: number[];

  /** The form version the requester was shown; null when the category has no form. */
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(1)
  formVersionId?: number | null;

  /** Answers keyed by question; validated against the form on the server. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  formAnswers?: Record<string, unknown>;
}
