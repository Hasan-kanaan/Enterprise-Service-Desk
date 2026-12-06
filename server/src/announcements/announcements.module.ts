import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../auth/auth.guard';
import { jwtConstants } from '../auth/auth.constants';
import { AnnouncementsController } from './announcements.controller';
import { AnnouncementsService } from './announcements.service';

@Module({
  imports: [JwtModule.register({ secret: jwtConstants.secret })],
  controllers: [AnnouncementsController],
  providers: [AuthGuard, AnnouncementsService],
})
export class AnnouncementsModule {}
