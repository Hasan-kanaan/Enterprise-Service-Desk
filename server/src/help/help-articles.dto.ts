import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { NameText } from '../common/input/text-decorators';
import { IsId } from '../common/input/ids';
import { NumberedListQuery } from '../common/pagination';
import { HELP_CURSOR_MAX_LENGTH } from './help-search-cursor';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const HELP_ARTICLE_STATUSES = [
  'DRAFT',
  'IN_REVIEW',
  'PUBLISHED',
  'ARCHIVED',
] as const;

export class ListHelpArticlesQuery extends NumberedListQuery {
  @IsOptional()
  @IsString()
  @MaxLength(HELP_CURSOR_MAX_LENGTH)
  declare cursor?: string;

  /** Support staff only; readers always get published articles. */
  @IsOptional()
  @IsIn(HELP_ARTICLE_STATUSES)
  status?: (typeof HELP_ARTICLE_STATUSES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsId()
  categoryId?: number;
}

export class SearchHelpArticlesQuery {
  @IsString()
  @MaxLength(120)
  q!: string;
}

export class SaveHelpArticleDto {
  @MinLength(3)
  @NameText(200)
  title!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(50000)
  body!: string;

  @ValidateIf((_o, value) => value !== undefined && value !== null)
  @IsId()
  categoryId?: number | null;
}

export class CreateHelpArticleDto extends SaveHelpArticleDto {
  @ValidateIf((_o, value) => value !== undefined && value !== null)
  @IsId()
  sourceTicketId?: number | null;
}

export class UpdateHelpArticleDto extends SaveHelpArticleDto {
  /** The version the editor started from; a newer save is a conflict. */
  @IsId()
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
  @MinLength(10, {
    message: 'Say in at least 10 characters what should change',
  })
  @MaxLength(2000)
  note!: string;
}
