import { Transform } from 'class-transformer';
import {
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateBy,
  ValidateIf,
} from 'class-validator';
import { IsId, isId } from '../../common/input/ids';

const MAX_RECIPIENT_TICKETS = 200;

function IsSendTo() {
  return ValidateBy({
    name: 'isSendTo',
    validator: {
      validate: (value: unknown) =>
        value === 'REQUESTER' ||
        value === 'ALL' ||
        (Array.isArray(value) &&
          value.length > 0 &&
          value.length <= MAX_RECIPIENT_TICKETS &&
          new Set(value).size === value.length &&
          value.every(isId)),
      defaultMessage: () =>
        'sendTo must be REQUESTER, ALL or a list of ticket numbers',
    },
  });
}

export class EditCommunicationDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  content!: string;

  @IsId()
  expectedCycleId!: number;
}

export class CreateCommunicationDto extends EditCommunicationDto {
  @IsUUID()
  clientRequestId!: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsSendTo()
  sendTo?: 'REQUESTER' | 'ALL' | number[];
}

export class DeleteCommunicationDto {
  @IsId()
  expectedCycleId!: number;
}
