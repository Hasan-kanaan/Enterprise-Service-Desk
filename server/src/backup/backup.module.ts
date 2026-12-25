import { Module } from '@nestjs/common';
import { MailModule } from '../auth/mail.module';
import { BackupScheduler } from './backup.scheduler';
import { BackupService } from './backup.service';

@Module({
  imports: [MailModule],
  providers: [BackupService, BackupScheduler],
  exports: [BackupService],
})
export class BackupModule {}
