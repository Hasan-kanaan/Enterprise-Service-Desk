import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Response targets: 1 minute to 90 business days of 24 hours. */
const SLA_MAX = 90 * 24 * 60;

export class UpdateSystemSettingsDto {
  @IsOptional()
  @IsBoolean()
  aiDraftAssistance?: boolean;

  @IsOptional()
  @IsBoolean()
  aiVoiceDictation?: boolean;

  @IsOptional()
  @IsBoolean()
  aiRoutingSuggestions?: boolean;

  @IsOptional()
  @IsBoolean()
  aiKnowledgeSuggestions?: boolean;

  @IsOptional()
  @IsIn(['HYBRID', 'KEYWORD'])
  helpSearchMode?: 'HYBRID' | 'KEYWORD';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8760)
  autoCloseAfterHours?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8760)
  autoCloseWarningHours?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8760)
  waitingReminderAfterHours?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  waitingReminderMax?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(8760)
  waitingAutoCloseAfterHours?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(86400)
  notificationEmailDelaySeconds?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  helpSearchHourlyLimit?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  helpSearchDailyLimit?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(SLA_MAX)
  slaCriticalResponseMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(SLA_MAX)
  slaCriticalResolutionMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(SLA_MAX)
  slaHighResponseMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(SLA_MAX)
  slaHighResolutionMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(SLA_MAX)
  slaMediumResponseMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(SLA_MAX)
  slaMediumResolutionMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(SLA_MAX)
  slaLowResponseMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(SLA_MAX)
  slaLowResolutionMinutes?: number;

  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
  defaultPriority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

  @IsOptional()
  @IsBoolean()
  slaCriticalAroundClock?: boolean;

  /** IANA timezone such as Asia/Beirut; checked by the service. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  businessTimezone?: string;

  /** ISO weekdays, 1 = Monday … 7 = Sunday. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  businessDays?: number[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1439)
  businessDayStartMinute?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  businessDayEndMinute?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  staleTicketDays?: number;

  @IsOptional()
  @IsBoolean()
  backupEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  mfaRequiredManagers?: boolean;

  @IsOptional()
  @IsBoolean()
  mfaRequiredAgents?: boolean;

  @IsOptional()
  @IsBoolean()
  mfaRequiredEmployees?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1439)
  backupTimeMinute?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(8760)
  slaManagerEscalationHours?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8760)
  approvalReminderHours?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  approvalReminderMax?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  approvalEscalationDays?: number;

  /** Empty text clears it. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(100)
  privacyContactName?: string | null;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsEmail()
  @MaxLength(254)
  privacyContactEmail?: string | null;

  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(100000)
  ticketExportMaxTickets?: number;
}
