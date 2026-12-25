import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PageNumbers } from '../../common/pagination';
import { NotificationType } from '../../../generated/prisma/client';

export const NOTIFICATION_READ_FILTERS = ['unread', 'read'] as const;

export class NotificationListQuery extends PageNumbers {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  cursor?: string;

  @IsOptional()
  @IsIn(NOTIFICATION_READ_FILTERS)
  status?: (typeof NOTIFICATION_READ_FILTERS)[number];

  @IsOptional()
  @IsEnum(NotificationType)
  type?: NotificationType;
}

export class ReadAllQuery {
  @IsOptional()
  @IsEnum(NotificationType)
  type?: NotificationType;
}
