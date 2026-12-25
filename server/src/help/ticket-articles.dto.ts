import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { IsId } from '../common/input/ids';
import { SaveHelpArticleDto } from './help-articles.dto';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ChooseWriterDto {
  @IsId()
  writerId!: number;
}

export class AskForArticleDto extends ChooseWriterDto {
  @IsId()
  ticketId!: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ArticleReasonDto {
  @Transform(trim)
  @IsString()
  @MinLength(10, { message: 'Give a reason of at least 10 characters' })
  @MaxLength(2000)
  reason!: string;
}

export class ImproveArticleDto extends SaveHelpArticleDto {
  @IsId()
  ticketId!: number;

  @IsId()
  articleId!: number;

  @IsId()
  expectedVersionId!: number;
}
