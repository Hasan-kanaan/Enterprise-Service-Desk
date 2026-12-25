import { IsBoolean, ValidateIf } from 'class-validator';
import { IsId } from '../../common/input/ids';

export class MergeTicketDto {
  @IsId()
  intoTicketId!: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  openSubtasksConfirmed?: boolean;
}
