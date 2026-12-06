import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { ListQuery } from '../common/list-query';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const HELP_ARTICLE_STATUSES = [
  'DRAFT',
  'IN_REVIEW',
  'PUBLISHED',
  'ARCHIVED',
] as const;

export class ListHelpArticlesQuery extends ListQuery {
  /** Support staff only; readers always get published articles. */
  @IsOptional()
  @IsIn(HELP_ARTICLE_STATUSES)
  status?: (typeof HELP_ARTICLE_STATUSES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  categoryId?: number;
}

export class SaveHelpArticleDto {
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(50000)
  body!: string;

  @ValidateIf((_o, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(1)
  categoryId?: number | null;
}

export class CreateHelpArticleDto extends SaveHelpArticleDto {
  @ValidateIf((_o, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(1)
  sourceTicketId?: number | null;
}

export class UpdateHelpArticleDto extends SaveHelpArticleDto {
  /** The version the editor started from; a newer save is a conflict. */
  @IsInt()
  @Min(1)
  expectedVersionId!: number;
}

export class HelpFeedbackDto {
  @IsBoolean()
  helpful!: boolean;

  /** The article was opened from a suggestion on a new ticket. */
  @IsOptional()
  @IsBoolean()
  fromSuggestion?: boolean;
}

export class HelpOpenedDto {
  @IsIn(['suggestion', 'other'])
  source!: 'suggestion' | 'other';
}

export class RequestChangesDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  note!: string;
}
