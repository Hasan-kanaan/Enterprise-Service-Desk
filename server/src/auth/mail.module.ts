import { Module } from '@nestjs/common';
import { MailProvider, SmtpMailProvider } from './mail.provider';

@Module({
  providers: [{ provide: MailProvider, useClass: SmtpMailProvider }],
  exports: [MailProvider],
})
export class MailModule {}
