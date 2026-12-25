import { IsOptional, IsString } from 'class-validator';
import { NameText } from '../../common/input/text-decorators';
import { IsId } from '../../common/input/ids';

export class CreateSubtaskDto {
  @NameText(200)
  title!: string;

  @IsString()
  description!: string;

  @IsOptional()
  @IsId()
  assignedTeamId?: number | null;

  @IsOptional()
  @IsId()
  assignedAgentId?: number | null;
}
