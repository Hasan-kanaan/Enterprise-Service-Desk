import { IsBoolean } from 'class-validator';

export class SetFigureReviewDto {
  @IsBoolean()
  reviewed!: boolean;
}
