import { Module } from '@nestjs/common';
import { AnalyticsModule } from './analytics/analytics.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { PrismaModule } from './prisma/prisma.module';
import { UsersModule } from './users/users.module';
import { OrganizationModule } from './organization/organization.module';
import { TicketsAuthorizationModule } from './tickets/tickets-authorization.module';
import { NotificationsModule } from './notifications/notifications.module';
import { CompanyKnowledgeModule } from './company-knowledge/company-knowledge.module';

import { HelpModule } from './help/help.module';
import { SettingsModule } from './settings/settings.module';
import { AnnouncementsModule } from './announcements/announcements.module';
import { AuditModule } from './audit/audit.module';
import { MonitoringModule } from './monitoring/monitoring.module';
import { PrivacyModule } from './privacy/privacy.module';
import { LimitsModule } from './limits/limits.module';
@Module({
  imports: [
    LimitsModule,
    AnalyticsModule,
    PrismaModule,
    UsersModule,
    AuthModule,
    OrganizationModule,
    TicketsAuthorizationModule,
    NotificationsModule,
    CompanyKnowledgeModule,
    HelpModule,
    SettingsModule,
    AnnouncementsModule,
    AuditModule,
    MonitoringModule,
    PrivacyModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
