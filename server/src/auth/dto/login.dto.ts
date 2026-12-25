import { Password } from '../password';
import { IsEmail, IsNotEmpty } from 'class-validator';
import { NormalizedEmail } from '../../common/input/text-decorators';

export class LoginDto {
  @NormalizedEmail()
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @IsNotEmpty()
  @Password(1)
  password!: string;
}
