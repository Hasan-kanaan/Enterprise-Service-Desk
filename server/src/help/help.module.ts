import { HelpStatsService } from './help-stats.service';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../auth/auth.guard';
import { jwtConstants } from '../auth/auth.constants';
import { HelpArticlesController } from './help-articles.controller';
import { HelpArticlesService } from './help-articles.service';
import { HelpSearchController } from './help-search.controller';
import { HelpSearchLimiter, HelpSearchService } from './help-search.service';
import { MissingArticlesController } from './missing-articles.controller';
import { MissingArticlesService } from './missing-articles.service';
import { UnsourcedTicketsController } from './unsourced-tickets.controller';
import { UnsourcedTicketsService } from './unsourced-tickets.service';
import { TicketArticlesController } from './ticket-articles.controller';
import { TicketArticlesService } from './ticket-articles.service';
import { HelpEmbeddingWorker } from './help-embedding.worker';
import { CompanyKnowledgeEmbeddingProvider } from '../company-knowledge/company-knowledge-embedding.provider';

@Module({
  imports: [JwtModule.register({ secret: jwtConstants.secret })],
  controllers: [
    HelpArticlesController,
    HelpSearchController,
    MissingArticlesController,
    UnsourcedTicketsController,
    TicketArticlesController,
  ],
  providers: [
    AuthGuard,
    HelpArticlesService,
    HelpSearchService,
    HelpSearchLimiter,
    HelpEmbeddingWorker,
    HelpStatsService,
    MissingArticlesService,
    UnsourcedTicketsService,
    TicketArticlesService,
    {
      provide: CompanyKnowledgeEmbeddingProvider,
      useFactory: () => new CompanyKnowledgeEmbeddingProvider(),
    },
  ],
  exports: [HelpArticlesService, HelpSearchService, MissingArticlesService],
})
export class HelpModule {}
