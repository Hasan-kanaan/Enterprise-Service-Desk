import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../auth/auth.guard';
import { jwtConstants } from '../auth/auth.constants';
import { NotificationsController } from './notifications.controller';
import { NotificationUnsubscribeController } from './notification-unsubscribe.controller';
import { NotificationsGateway } from './notifications.gateway';
import { NotificationsListener } from './notifications.listener';
import { MailModule } from '../auth/mail.module';
import { NotificationEmailService } from './notification-email.service';
import { NotificationEmailScheduler } from './notification-email.scheduler';
import { AccountInvitationEmailService } from './account-invitation-email.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    MailModule,
    AuthModule,
    JwtModule.register({ secret: jwtConstants.secret }),
  ],
  controllers: [NotificationsController, NotificationUnsubscribeController],
  providers: [
    AuthGuard,
    NotificationsGateway,
    NotificationsListener,
    NotificationEmailService,
    NotificationEmailScheduler,
    AccountInvitationEmailService,
  ],
})
export class NotificationsModule {}
