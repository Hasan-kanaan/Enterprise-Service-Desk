import { IsEnum, IsOptional } from 'class-validator';
import { CompanyKnowledgeAudience } from '../../../generated/prisma/client';

export class UploadDocumentDto {
  @IsOptional()
  @IsEnum(CompanyKnowledgeAudience)
  audience?: CompanyKnowledgeAudience;
}

export class SetDocumentAudienceDto {
  @IsEnum(CompanyKnowledgeAudience)
  audience!: CompanyKnowledgeAudience;
}
