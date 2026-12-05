import { IsInt, IsPositive, IsString, MaxLength } from 'class-validator';

export const COMPANY_KNOWLEDGE_REVISION_MAX_LENGTH = 2_000_000;

export class SaveRevisionDto {
  @IsInt()
  @IsPositive()
  baseRevisionId!: number;

  @IsString()
  @MaxLength(COMPANY_KNOWLEDGE_REVISION_MAX_LENGTH)
  text!: string;
}
