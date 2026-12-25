import { Logger } from '@nestjs/common';
import { BackupScheduler } from '../backup/backup.scheduler';
import { CompanyKnowledgeEmbeddingWorker } from '../company-knowledge/company-knowledge-embedding.worker';
import { CompanyKnowledgeProcessingWorker } from '../company-knowledge/company-knowledge-processing.worker';
import { HelpEmbeddingWorker } from '../help/help-embedding.worker';
import { HelpStatsService } from '../help/help-stats.service';
import { NotificationEmailScheduler } from '../notifications/notification-email.scheduler';
import { DataExportService } from '../privacy/exports/data-export.service';
import { RetentionScheduler } from '../privacy/privacy.module';
import { AutoCloseScheduler } from '../tickets/auto-close.scheduler';
import { TicketRemindersScheduler } from '../tickets/ticket-reminders.scheduler';
import { STARTUP_RUN_DELAY_MS } from './job-timer';

type Job = {
  onApplicationBootstrap(): void;
  onModuleDestroy(): unknown;
};

describe('Background jobs after startup', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each([
    [AutoCloseScheduler, 'trigger'],
    [TicketRemindersScheduler, 'trigger'],
    [NotificationEmailScheduler, 'trigger'],
    [HelpEmbeddingWorker, 'trigger'],
    [HelpStatsService, 'fold'],
    [CompanyKnowledgeEmbeddingWorker, 'trigger'],
    [CompanyKnowledgeProcessingWorker, 'trigger'],
    [BackupScheduler, 'tick'],
    [RetentionScheduler, 'tick'],
    [DataExportService, 'tick'],
  ] as [{ name: string; prototype: object }, string][])(
    '%p runs within seconds of startup and stops on shutdown',
    async (type, method) => {
      const run = jest.fn().mockResolvedValue(undefined);
      const job = Object.assign(Object.create(type.prototype) as Job, {
        [method]: run,
        logger: new Logger('test'),
        embeddings: { enabled: true },
      });
      job.onApplicationBootstrap();
      expect(run).not.toHaveBeenCalled();
      jest.advanceTimersByTime(STARTUP_RUN_DELAY_MS);
      expect(run).toHaveBeenCalled();
      await job.onModuleDestroy();
      run.mockClear();
      jest.advanceTimersByTime(24 * 3_600_000);
      expect(run).not.toHaveBeenCalled();
    },
  );
});
