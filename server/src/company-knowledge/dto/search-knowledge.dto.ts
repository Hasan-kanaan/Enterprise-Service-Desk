import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  COMPANY_KNOWLEDGE_SEARCH_MAX_LIMIT,
  COMPANY_KNOWLEDGE_SEARCH_MAX_QUERY_LENGTH,
} from '../company-knowledge-search.service';

export class SearchKnowledgeDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(COMPANY_KNOWLEDGE_SEARCH_MAX_QUERY_LENGTH)
  q!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(COMPANY_KNOWLEDGE_SEARCH_MAX_LIMIT)
  limit?: number;
}
