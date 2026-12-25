import { Transform } from 'class-transformer';
import { IsOptional, Matches, ValidateIf } from 'class-validator';
import { NameText } from '../../common/input/text-decorators';
import { IsId } from '../../common/input/ids';
import { normalizePhone } from '../../auth/phone';

export class UpdateUserMetadataDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @NameText(100)
  displayName?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @NameText(100)
  jobTitle?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => normalizePhone(value))
  @Matches(/^\+[1-9]\d{7,14}$/)
  phoneNumber?: string | null;

  @IsOptional()
  @IsId()
  regionId?: number | null;

  @IsOptional()
  @IsId()
  departmentId?: number | null;
}
