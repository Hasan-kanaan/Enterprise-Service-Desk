import { IsString, MaxLength } from 'class-validator';
import { IsId } from '../../common/input/ids';

export const COMPANY_KNOWLEDGE_REVISION_MAX_LENGTH = 2_000_000;

export class SaveRevisionDto {
  @IsId()
  baseRevisionId!: number;

  @IsString()
  @MaxLength(COMPANY_KNOWLEDGE_REVISION_MAX_LENGTH)
  text!: string;
}
