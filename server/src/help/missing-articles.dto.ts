import { IsIn, IsOptional } from 'class-validator';
import { PageNumbers } from '../common/pagination';

const DAY = 86_400_000;

export const periodStart = (days?: string) =>
  new Date(days ? Date.now() - Number(days) * DAY : 0);

export class ListMissingArticlesQuery extends PageNumbers {
  @IsOptional()
  @IsIn(['7', '30', '90'])
  days?: string;
}
