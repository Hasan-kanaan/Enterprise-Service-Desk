import { IsInt, IsPositive } from 'class-validator';

export class PublishVersionDto {
  @IsInt()
  @IsPositive()
  revisionId!: number;
}
