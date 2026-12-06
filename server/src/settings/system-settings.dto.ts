import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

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
}
