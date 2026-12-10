import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ListQuery } from '../../common/list-query';

export class ListUsersDto extends ListQuery {
  @IsOptional()
  @IsString()
  @MaxLength(256)
  role?: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  status?: string;

  /** Only active people with at least one deactivated line manager. */
  @IsOptional()
  @IsIn(['true'])
  lineManagerInactive?: 'true';

  /** Only active people with no line manager at all. */
  @IsOptional()
  @IsIn(['true'])
  noLineManager?: 'true';
}
