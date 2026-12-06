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

@Module({
  imports: [MailModule, JwtModule.register({ secret: jwtConstants.secret })],
  controllers: [NotificationsController, NotificationUnsubscribeController],
  providers: [
    AuthGuard,
    NotificationsGateway,
    NotificationsListener,
    NotificationEmailService,
    NotificationEmailScheduler,
  ],
})
export class NotificationsModule {}
