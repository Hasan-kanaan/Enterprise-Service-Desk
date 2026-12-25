import { IsEnum, IsOptional } from 'class-validator';
import { NameText } from '../../common/input/text-decorators';
import { IsId } from '../../common/input/ids';
import { TeamScope } from '../../../generated/prisma/client';

export class CreateTeamDto {
  @NameText(150)
  name!: string;

  @IsEnum(TeamScope)
  scope!: TeamScope;

  @IsOptional()
  @IsId()
  regionId?: number;
}
