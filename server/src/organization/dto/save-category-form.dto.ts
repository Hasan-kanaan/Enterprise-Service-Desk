import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class SaveCategoryFormDto {
  /** Guidance shown to requesters under the category picker. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  hint?: string | null;

  /** The questions, checked in detail by normalizeFields. */
  @IsArray()
  fields!: unknown[];
}

export class SaveCategoryApprovalDto {
  /** Null: no approval. PRIMARY is the usual choice. */
  @ValidateIf((_object, value) => value !== null)
  @IsIn(['PRIMARY', 'ANY', 'ALL'])
  approvalRule!: 'PRIMARY' | 'ANY' | 'ALL' | null;
}

export class SetDepartmentHeadDto {
  /** Null clears the head. Any active account may be chosen. */
  @ValidateIf((_object, value) => value !== null)
  @IsInt()
  @Min(1)
  userId!: number | null;
}
