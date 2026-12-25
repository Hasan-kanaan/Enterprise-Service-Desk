import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  ValidateNested,
} from 'class-validator';
import { NotificationType } from '../../../generated/prisma/client';

export class NotificationPreferenceItem {
  @IsEnum(NotificationType)
  type!: NotificationType;

  @IsBoolean()
  email!: boolean;
}

export class UpdateNotificationPreferencesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(Object.values(NotificationType).length)
  @ValidateNested({ each: true })
  @Type(() => NotificationPreferenceItem)
  items!: NotificationPreferenceItem[];
}
