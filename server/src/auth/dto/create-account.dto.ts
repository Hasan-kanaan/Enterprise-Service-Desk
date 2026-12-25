import { Transform } from 'class-transformer';
import { IsOptional, Matches } from 'class-validator';
import { NameText, NormalizedEmail } from '../../common/input/text-decorators';
import { normalizePhone } from '../phone';
import { IsEmail, IsEnum, IsNotEmpty } from 'class-validator';
import { UserRole } from '../../users/user-role.enum';

export class CreateAccountDto {
  @NameText(100)
  displayName!: string;

  @NameText(100)
  jobTitle!: string;

  @NormalizedEmail()
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => normalizePhone(value))
  @Matches(/^\+[1-9]\d{7,14}$/)
  phoneNumber?: string;

  @IsEnum(UserRole)
  role!: UserRole;
}
