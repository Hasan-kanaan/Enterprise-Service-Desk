import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, Length } from 'class-validator';
import { IsId } from '../../common/input/ids';
import { UserRole } from '../../users/user-role.enum';

/** A code from the authenticator app (6 digits) or a recovery code. */
export class MfaCodeDto {
  @IsString()
  @Length(6, 20)
  code!: string;
}

export class MfaOptionalCodeDto {
  @IsOptional()
  @IsString()
  @Length(6, 20)
  code?: string;
}

export class MfaLoginDto extends MfaCodeDto {
  @IsString()
  @Length(10, 200)
  challenge!: string;
}

export class MfaResetDto extends MfaCodeDto {
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class MfaRequiredDto {
  @IsBoolean()
  required!: boolean;
}

export class MfaSetupConfirmDto extends MfaCodeDto {
  @IsOptional()
  @IsString()
  @Length(1, 40)
  setupCode?: string;
}

export class MfaRequirementImpactDto {
  @IsOptional()
  @Type(() => Number)
  @IsId()
  userId?: number;

  @IsOptional()
  @IsIn([UserRole.MANAGER, UserRole.AGENT, UserRole.EMPLOYEE])
  role?: UserRole;
}
