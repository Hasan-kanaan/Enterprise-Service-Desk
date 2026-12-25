import {
  IsEmail,
  IsBoolean,
  IsOptional,
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';
import { NameText, NormalizedEmail } from '../../common/input/text-decorators';

export class SetupDto {
  @NameText(100)
  displayName!: string;

  @NameText(100)
  jobTitle!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  setupSecret!: string;

  @NormalizedEmail()
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @IsOptional()
  @IsBoolean()
  restart?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
}
