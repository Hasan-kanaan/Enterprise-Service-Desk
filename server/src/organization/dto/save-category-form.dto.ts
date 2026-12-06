import { IsArray, IsOptional, IsString, MaxLength } from 'class-validator';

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
