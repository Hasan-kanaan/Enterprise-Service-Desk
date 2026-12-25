import { SlaBackfillService } from './sla-backfill.service';
import { AttachmentsController } from './attachments.controller';
import { AttachmentStorage, AttachmentUploads } from './attachment-storage';
import { createAttachmentStorage } from './google-cloud-storage';
import { Module } from '@nestjs/common';
import { TicketCommunicationController } from './ticket-communication.controller';
import { TicketCommunicationService } from './ticket-communication.service';
import { TicketAuthorizationService } from './ticket-authorization.service';
import { TicketVisibilityService } from './ticket-visibility.service';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { JwtModule } from '@nestjs/jwt';
import { jwtConstants } from '../auth/auth.constants';
import { TicketsController } from './tickets.controller';
import { TicketsService } from './tickets.service';
import { TicketRoutingController } from './ticket-routing.controller';
import { TicketRoutingService } from './ticket-routing.service';
import { TicketWorkspaceController } from './ticket-workspace.controller';
import { TicketAssignmentBoardService } from './ticket-assignment-board.service';
import { TicketOptionsController } from './ticket-options.controller';
import { WorkHistoryController } from './work-history.controller';
import { WorkHistoryService } from './work-history.service';
import { AutoCloseService } from './auto-close.service';
import { AutoCloseScheduler } from './auto-close.scheduler';
import { TicketRemindersService } from './ticket-reminders.service';
import { TicketRemindersScheduler } from './ticket-reminders.scheduler';
import { SlaEscalationService } from './sla-escalation.service';
import { AiRateLimiter } from '../ai/ai-rate-limiter';
import { TicketKnowledgeSuggestionsController } from '../ai/ticket-knowledge-suggestions.controller';
import { TicketKnowledgeSuggestionsService } from '../ai/ticket-knowledge-suggestions.service';
import { AssistantController } from '../ai/assistant/assistant.controller';
import { AssistantService } from '../ai/assistant/assistant.service';
import { AssistantFeedbackService } from '../ai/assistant/assistant-feedback.service';
import { AssistantToolsService } from '../ai/assistant/assistant-tools.service';
import { AssistantChatsService } from '../ai/assistant/assistant-chats.service';
import { AssistantSummaryWorker } from '../ai/assistant/assistant-summary.worker';
import {
  AssistantModel,
  GeminiAssistantModel,
} from '../ai/assistant/assistant-model';
import { TicketWatchersController } from './ticket-watchers.controller';
import { TicketWatchersService } from './ticket-watchers.service';
import { HelpModule } from '../help/help.module';
import { CompanyKnowledgeModule } from '../company-knowledge/company-knowledge.module';

import { BulkTicketActionsController } from './bulk/bulk-ticket-actions.controller';
import { BulkTicketActionsService } from './bulk/bulk-ticket-actions.service';
import { TicketLinksController } from './links/ticket-links.controller';
import { TicketLinksService } from './links/ticket-links.service';
import { TicketMergeController } from './links/ticket-merge.controller';
import { TicketMergeService } from './links/ticket-merge.service';
import { ReplyTemplatesController } from './templates/reply-templates.controller';
import { ReplyTemplatesService } from './templates/reply-templates.service';
import { SavedTicketViewsController } from './views/saved-ticket-views.controller';
import { SavedTicketViewsService } from './views/saved-ticket-views.service';
import { TicketLiveGateway } from './live/ticket-live.gateway';
import { TicketLiveListener } from './live/ticket-live.listener';
import { TicketRatingController } from './ticket-rating.controller';
import { TicketRatingService } from './ticket-rating.service';
import { ApprovalsController } from '../approvals/approvals.controller';
import { AdminApprovalsController } from '../approvals/admin-approvals.controller';
import { ApprovalsService } from '../approvals/approvals.service';
import { ApprovalRemindersService } from '../approvals/approval-reminders.service';
@Module({
  imports: [
    JwtModule.register({ secret: jwtConstants.secret }),
    CompanyKnowledgeModule,
    HelpModule,
  ],
  controllers: [
    TicketLinksController,
    TicketMergeController,
    BulkTicketActionsController,
    ReplyTemplatesController,
    SavedTicketViewsController,
    TicketWatchersController,
    AssistantController,
    TicketKnowledgeSuggestionsController,
    WorkHistoryController,
    AttachmentsController,
    TicketCommunicationController,
    TicketsController,
    TicketRoutingController,
    TicketOptionsController,
    TicketWorkspaceController,
    TicketRatingController,
    ApprovalsController,
    AdminApprovalsController,
  ],
  providers: [
    ApprovalsService,
    ApprovalRemindersService,
    TicketLinksService,
    TicketMergeService,
    BulkTicketActionsService,
    ReplyTemplatesService,
    SavedTicketViewsService,
    TicketLiveGateway,
    TicketLiveListener,
    TicketWatchersService,
    AssistantService,
    AssistantToolsService,
    AssistantFeedbackService,
    AssistantChatsService,
    AssistantSummaryWorker,
    { provide: AssistantModel, useClass: GeminiAssistantModel },
    TicketKnowledgeSuggestionsService,
    AiRateLimiter,
    AutoCloseService,
    AutoCloseScheduler,
    TicketRemindersService,
    TicketRemindersScheduler,
    SlaEscalationService,
    TicketRatingService,
    WorkHistoryService,
    { provide: AttachmentStorage, useFactory: () => createAttachmentStorage() },
    AttachmentUploads,
    TicketCommunicationService,
    TicketAuthorizationService,
    TicketRoutingService,
    TicketAssignmentBoardService,
    TicketVisibilityService,
    TicketsService,
    SlaBackfillService,
    AuthGuard,
    RolesGuard,
  ],
  exports: [
    TicketAuthorizationService,
    TicketVisibilityService,
    WorkHistoryService,
    AttachmentStorage,
  ],
})
export class TicketsAuthorizationModule {}
