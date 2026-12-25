import { EMAIL_DOMAIN, normalizeEmailDomain } from './email-domains';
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
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { IsNameText, NormalizedEmail } from '../common/input/text-decorators';
import { WholeNumber } from './whole-number.decorator';
import { cleanName } from '../common/input/text-rules';

/** Response targets: 1 minute to 90 business days of 24 hours. */
const SLA_MAX = 90 * 24 * 60;

export class UpdateSystemSettingsDto {
  @IsOptional()
  @IsBoolean()
  aiVoiceDictation?: boolean;

  @IsOptional()
  @IsBoolean()
  aiKnowledgeSuggestions?: boolean;

  @IsOptional()
  @IsBoolean()
  aiAgent?: boolean;

  @IsOptional()
  @IsIn(['HYBRID', 'KEYWORD'])
  helpSearchMode?: 'HYBRID' | 'KEYWORD';

  @WholeNumber('Close resolved tickets after', 2, 8760)
  autoCloseAfterHours?: number;

  @WholeNumber('Warn before closing', 1, 8760)
  autoCloseWarningHours?: number;

  @WholeNumber('"Waiting on you" reminder every', 1, 8760)
  waitingReminderAfterHours?: number;

  @WholeNumber('Reminders per wait', 0, 10)
  waitingReminderMax?: number;

  @WholeNumber('Close tickets with no requester reply after', 2, 8760, {
    zeroTurnsOff: true,
  })
  waitingAutoCloseAfterHours?: number;

  @WholeNumber('Email notifications after', 0, 86400)
  notificationEmailDelaySeconds?: number;

  @WholeNumber('New AI searches per person', 0, 1000)
  helpSearchHourlyLimit?: number;

  @WholeNumber('New AI searches for everyone', 0, 100000)
  helpSearchDailyLimit?: number;

  @WholeNumber('Critical first response target in minutes', 1, SLA_MAX)
  slaCriticalResponseMinutes?: number;

  @WholeNumber('Critical resolution target in minutes', 1, SLA_MAX)
  slaCriticalResolutionMinutes?: number;

  @WholeNumber('High first response target in minutes', 1, SLA_MAX)
  slaHighResponseMinutes?: number;

  @WholeNumber('High resolution target in minutes', 1, SLA_MAX)
  slaHighResolutionMinutes?: number;

  @WholeNumber('Medium first response target in minutes', 1, SLA_MAX)
  slaMediumResponseMinutes?: number;

  @WholeNumber('Medium resolution target in minutes', 1, SLA_MAX)
  slaMediumResolutionMinutes?: number;

  @WholeNumber('Low first response target in minutes', 1, SLA_MAX)
  slaLowResponseMinutes?: number;

  @WholeNumber('Low resolution target in minutes', 1, SLA_MAX)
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

  @WholeNumber('Opens at (minutes after midnight)', 0, 1439)
  businessDayStartMinute?: number;

  @WholeNumber('Closes at (minutes after midnight)', 1, 1440)
  businessDayEndMinute?: number;

  @WholeNumber('Flag tickets with no activity after', 0, 365)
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

  @WholeNumber('Start the backup at (minutes after midnight)', 0, 1439)
  backupTimeMinute?: number;

  @WholeNumber('Remind approvers every', 1, 8760)
  approvalReminderHours?: number;

  @WholeNumber('Reminders per approver', 0, 10)
  approvalReminderMax?: number;

  @WholeNumber('Pass undecided approvals up after', 1, 365)
  approvalEscalationDays?: number;

  /** Empty text clears it. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? cleanName(value) || null : value,
  )
  @IsNameText()
  @MaxLength(100)
  privacyContactName?: string | null;

  @IsOptional()
  @NormalizedEmail({ emptyAsNull: true })
  @IsEmail()
  @MaxLength(254)
  privacyContactEmail?: string | null;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? [
          ...new Set(
            value.map((item: unknown) =>
              typeof item === 'string' ? normalizeEmailDomain(item) : item,
            ),
          ),
        ]
      : value,
  )
  @IsArray()
  @ArrayMaxSize(50)
  @Matches(EMAIL_DOMAIN, {
    each: true,
    message: 'Enter company domains like example.com, without a name or @.',
  })
  allowedEmailDomains?: string[];

  @WholeNumber('Most tickets in one export', 100, 100000)
  ticketExportMaxTickets?: number;
}
