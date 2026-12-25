import { NameText } from '../../common/input/text-decorators';

export class CreateNameDto {
  @NameText(100)
  name!: string;
}

export class RenameTeamDto {
  @NameText(150)
  name!: string;
}
