import {
  ArrayMaxSize,
  ArrayUnique,
  IsBoolean,
  IsObject,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { NameText } from '../../common/input/text-decorators';
import { IsId, IsIdArray } from '../../common/input/ids';
import { ASSISTANT_LIMITS } from './assistant.contract';

export class SendAssistantMessageDto {
  @IsString()
  @Matches(/\S/, { message: 'Write a message' })
  @MaxLength(ASSISTANT_LIMITS.messageChars)
  text!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  clientMessageId!: string;
}

export class ConfirmDraftDto {
  @ValidateIf((_object, value) => value !== undefined)
  @NameText(ASSISTANT_LIMITS.titleChars)
  title?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'Add a description' })
  @MaxLength(ASSISTANT_LIMITS.descriptionChars)
  description?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsId()
  categoryId?: number;

  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsId()
  formVersionId?: number | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  formAnswers?: Record<string, string | number | boolean>;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  allRegions?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsIdArray()
  affectedRegionIds?: number[];

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  allDepartments?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsIdArray()
  affectedDepartmentIds?: number[];
}

export class SendReplyDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Matches(/\S/, { message: 'Write a reply' })
  @MaxLength(ASSISTANT_LIMITS.replyChars)
  text!: string;
}
