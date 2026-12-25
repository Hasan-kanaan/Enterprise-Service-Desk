import { ArrayUnique, IsBoolean, IsEnum } from 'class-validator';
import { IsIdArray } from '../../common/input/ids';
import { TicketRoutingStrategy } from '../../../generated/prisma/client';

export class UpdateTicketRoutingDto {
  @IsBoolean()
  enabled!: boolean;

  @IsEnum(TicketRoutingStrategy)
  strategy!: TicketRoutingStrategy;
}

export class UpdateCategorySpecialtiesDto {
  @ArrayUnique()
  @IsIdArray()
  specialtyIds!: number[];
}
