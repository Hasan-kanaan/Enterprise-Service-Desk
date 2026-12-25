import { IsEmail, IsIn, IsString, MaxLength } from 'class-validator';
import { NormalizedEmail } from '../../common/input/text-decorators';
import { Password } from '../password';

export class ResetPasswordDto {
  @Password()
  newPassword!: string;
}

export class ChangePasswordDto extends ResetPasswordDto {
  @Password(1)
  currentPassword!: string;
}

export class AccountEmailDto {
  @NormalizedEmail() @IsEmail() @MaxLength(255) email!: string;
}
export class ConsumeActionDto extends ResetPasswordDto {
  @IsString() @MaxLength(128) token!: string;
}

export class LinkCheckDto {
  @IsString() @MaxLength(128) token!: string;
  @IsIn(['activate', 'reset-password']) action!: 'activate' | 'reset-password';
}

export class EmptyAccountActionDto {}
