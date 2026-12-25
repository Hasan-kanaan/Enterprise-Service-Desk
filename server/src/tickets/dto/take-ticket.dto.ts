import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { IsId } from '../../common/input/ids';

export class TakeTicketDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsId()
  teamId?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1, { message: 'Say why you are changing the team of this ticket' })
  @MaxLength(2000)
  reason?: string;
}
