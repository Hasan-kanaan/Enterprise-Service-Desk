import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ReopenTicketDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(10, {
    message: 'Say in at least 10 characters why you are reopening the ticket',
  })
  @MaxLength(2000)
  reason!: string;
}
