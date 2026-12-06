import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { AnnouncementLevel } from '../../generated/prisma/client';

export const ANNOUNCEMENT_MAX = 300;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateAnnouncementDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(ANNOUNCEMENT_MAX)
  message!: string;

  @IsEnum(AnnouncementLevel)
  level!: AnnouncementLevel;

  /** When it appears; defaults to now. */
  @IsOptional()
  @IsDateString({ strict: true })
  startsAt?: string;

  /** When it disappears by itself; null keeps it until someone ends it. */
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsDateString({ strict: true })
  endsAt?: string | null;
}

export class UpdateAnnouncementDto extends CreateAnnouncementDto {
  @IsDateString({ strict: true })
  expectedUpdatedAt!: string;
}

export class EndAnnouncementDto {
  @IsDateString({ strict: true })
  expectedUpdatedAt!: string;
}
