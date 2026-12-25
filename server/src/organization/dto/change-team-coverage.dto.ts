import { IsEnum, IsOptional } from 'class-validator';
import { IsId } from '../../common/input/ids';
import { TeamScope } from '../../../generated/prisma/client';

export class ChangeTeamCoverageDto {
  @IsEnum(TeamScope)
  scope!: TeamScope;

  @IsOptional()
  @IsId()
  regionId?: number | null;
}
