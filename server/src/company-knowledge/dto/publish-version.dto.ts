import { IsId } from '../../common/input/ids';

export class PublishVersionDto {
  @IsId()
  revisionId!: number;
}
