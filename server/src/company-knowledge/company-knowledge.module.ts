import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../auth/auth.guard';
import { jwtConstants } from '../auth/auth.constants';
import { RolesGuard } from '../auth/roles.guard';
import { CompanyKnowledgeController } from './company-knowledge.controller';
import {
  CompanyKnowledgeStorage,
  createCompanyKnowledgeStorage,
} from './company-knowledge.storage';
import { CompanyKnowledgeService } from './company-knowledge.service';
import { CompanyKnowledgeTextExtractionService } from './company-knowledge-text-extraction.service';
import { CompanyKnowledgeProcessingWorker } from './company-knowledge-processing.worker';
import { CompanyKnowledgeStatusGateway } from './company-knowledge-status.gateway';
import { CompanyKnowledgeEmbeddingProvider } from './company-knowledge-embedding.provider';
import { CompanyKnowledgeRerankProvider } from './company-knowledge-rerank.provider';
import { CompanyKnowledgeSearchService } from './company-knowledge-search.service';
import {
  COMPANY_KNOWLEDGE_EMBEDDING_LIMITS,
  CompanyKnowledgeEmbeddingWorker,
  companyKnowledgeEmbeddingLimits,
} from './company-knowledge-embedding.worker';
import { CompanyKnowledgeDoclingHttpAdapter } from './company-knowledge-docling-http.adapter';
import {
  COMPANY_KNOWLEDGE_DOCLING_CONFIG,
  companyKnowledgeDoclingConfig,
  type CompanyKnowledgeDoclingConfig,
} from './company-knowledge-docling.config';
import {
  COMPANY_KNOWLEDGE_DOCLING_TASK_PORT,
  type CompanyKnowledgeDoclingTaskPort,
} from './company-knowledge-docling-task.port';

@Module({
  imports: [JwtModule.register({ secret: jwtConstants.secret })],
  controllers: [CompanyKnowledgeController],
  providers: [
    AuthGuard,
    RolesGuard,
    CompanyKnowledgeService,
    CompanyKnowledgeTextExtractionService,
    CompanyKnowledgeProcessingWorker,
    CompanyKnowledgeEmbeddingWorker,
    CompanyKnowledgeStatusGateway,
    CompanyKnowledgeSearchService,
    {
      provide: CompanyKnowledgeEmbeddingProvider,
      useFactory: () => new CompanyKnowledgeEmbeddingProvider(),
    },
    {
      provide: CompanyKnowledgeRerankProvider,
      useFactory: () => new CompanyKnowledgeRerankProvider(),
    },
    {
      provide: COMPANY_KNOWLEDGE_EMBEDDING_LIMITS,
      useFactory: () => companyKnowledgeEmbeddingLimits(),
    },
    {
      provide: CompanyKnowledgeStorage,
      useFactory: () => createCompanyKnowledgeStorage(),
    },
    {
      provide: COMPANY_KNOWLEDGE_DOCLING_CONFIG,
      useFactory: () => companyKnowledgeDoclingConfig(),
    },
    {
      provide: COMPANY_KNOWLEDGE_DOCLING_TASK_PORT,
      inject: [COMPANY_KNOWLEDGE_DOCLING_CONFIG, CompanyKnowledgeStorage],
      useFactory: (
        config: CompanyKnowledgeDoclingConfig,
        storage: CompanyKnowledgeStorage,
      ): CompanyKnowledgeDoclingTaskPort | undefined =>
        config.enabled
          ? new CompanyKnowledgeDoclingHttpAdapter(storage, config)
          : undefined,
    },
  ],
  exports: [CompanyKnowledgeSearchService],
})
export class CompanyKnowledgeModule {}
