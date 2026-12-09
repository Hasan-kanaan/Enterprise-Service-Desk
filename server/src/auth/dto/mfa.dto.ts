import { IsBoolean, IsOptional, IsString, Length } from 'class-validator';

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
