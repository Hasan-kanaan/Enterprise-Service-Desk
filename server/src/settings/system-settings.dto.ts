import { IsBoolean, IsIn, IsOptional } from 'class-validator';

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
}
