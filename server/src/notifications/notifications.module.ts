import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../auth/auth.guard';
import { jwtConstants } from '../auth/auth.constants';
import { NotificationsController } from './notifications.controller';
import { NotificationsGateway } from './notifications.gateway';
import { NotificationsListener } from './notifications.listener';

@Module({
  imports: [JwtModule.register({ secret: jwtConstants.secret })],
  controllers: [NotificationsController],
  providers: [AuthGuard, NotificationsGateway, NotificationsListener],
})
export class NotificationsModule {}
