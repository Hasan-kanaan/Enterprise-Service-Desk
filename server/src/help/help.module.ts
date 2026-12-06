import { HelpStatsService } from './help-stats.service';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../auth/auth.guard';
import { jwtConstants } from '../auth/auth.constants';
import { HelpArticlesController } from './help-articles.controller';
import { HelpArticlesService } from './help-articles.service';
import { HelpSearchController } from './help-search.controller';
import { HelpSearchLimiter, HelpSearchService } from './help-search.service';
import { HelpEmbeddingWorker } from './help-embedding.worker';
import { CompanyKnowledgeEmbeddingProvider } from '../company-knowledge/company-knowledge-embedding.provider';

@Module({
  imports: [JwtModule.register({ secret: jwtConstants.secret })],
  controllers: [HelpArticlesController, HelpSearchController],
  providers: [
    AuthGuard,
    HelpArticlesService,
    HelpSearchService,
    HelpSearchLimiter,
    HelpEmbeddingWorker,
    HelpStatsService,
    {
      provide: CompanyKnowledgeEmbeddingProvider,
      useFactory: () => new CompanyKnowledgeEmbeddingProvider(),
    },
  ],
  exports: [HelpArticlesService, HelpSearchService],
})
export class HelpModule {}
