import {
  ConflictException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { pipeline } from 'node:stream/promises';
import type { Client } from 'pg';
import { MailProvider, mailConfig } from '../auth/mail.provider';
import { recordAudit } from '../audit/audit';
import { notify } from '../notifications/notification-events';
import { redactText } from '../observability/redact';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor } from '../prisma/transactions';
import { deployedMode } from '../security/security.config';
import { runtimeSettings } from '../settings/runtime-settings';
import {
  Prisma,
  UserRole,
  type BackupRun,
} from '../../generated/prisma/client';
import { backupConfig, describeTarget } from './backup.config';
import { encryptStream, measureStream } from './backup-crypto';
import { backupSucceededEmail } from './backup-email';
import {
  BACKUP_STALE_AFTER_MS,
  nextBackupAt,
  retainedSince,
  scheduledSlot,
  storageEstimate,
} from './backup-schedule';
import { backupObjectName, backupTier, backupWriter } from './backup-store';
import {
  compareVersions,
  errorMessage,
  parseServerVersion,
  pgClient,
  startDump,
  toolVersion,
  type ToolCheck,
} from './pg-tools';

/** One advisory lock key for every backup, on every server process. */
const BACKUP_LOCK_SQL = `SELECT pg_try_advisory_lock(hashtext('service-desk.database-backup')) AS locked`;

type Actor = { id: number; role: UserRole; sessionVersion?: number };

function failureText(error: unknown) {
  return redactText(errorMessage(error, 'Unknown backup error')).slice(0, 500);
}

@Injectable()
export class BackupService {
  private readonly logger = new Logger('DatabaseBackup');
  /** The backup this process is running, if any (tests wait on it). */
  private current?: Promise<unknown>;
  /** Tests replace pg_dump with a stand-in command. */
  dumpCommand: { command: string; args: string[] } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly mail?: MailProvider,
  ) {}

  /** Resolves when the backup this process started has finished. */
  async idle() {
    await this.current?.catch(() => {});
  }

  private databaseUrl() {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    return url;
  }

  async toolCheck(tools = backupConfig().tools): Promise<ToolCheck> {
    const [pgDump, rows] = await Promise.all([
      toolVersion('pg_dump', tools),
      this.prisma.$queryRaw<{ server_version_num: string }[]>`
        SELECT current_setting('server_version_num') AS server_version_num`.catch(
        () => [],
      ),
    ]);
    return compareVersions(
      pgDump,
      rows[0] ? parseServerVersion(rows[0].server_version_num) : null,
    );
  }

  /** Holds the backup lock on its own connection; null when it is taken. */
  private async lock(): Promise<Client | null> {
    const client = pgClient(this.databaseUrl());
    await client.connect();
    try {
      const result = await client.query<{ locked: boolean }>(BACKUP_LOCK_SQL);
      if (result.rows[0]?.locked) return client;
    } catch (error) {
      await client.end().catch(() => {});
      throw error;
    }
    await client.end().catch(() => {});
    return null;
  }

  /** Runs left RUNNING by a process that stopped mid-backup. Lock held. */
  private async closeInterrupted() {
    await this.prisma.backupRun.updateMany({
      where: { status: 'RUNNING' },
      data: {
        status: 'FAILED',
        finishedAt: new Date(),
        error: 'Interrupted: the server stopped during the backup',
      },
    });
  }

  /** "Back up now": starts a backup and returns at once; audited. */
  async startManual(actor: Actor) {
    const { problem } = backupConfig();
    if (problem)
      throw new ConflictException(`Backups are not set up: ${problem}`);
    const lock = await this.lock();
    if (!lock) throw new ConflictException('A backup is already running');
    let run: BackupRun;
    try {
      await this.closeInterrupted();
      run = await this.prisma.$transaction(async (db) => {
        await requireActiveActor(db, actor);
        const created = await db.backupRun.create({
          data: { trigger: 'MANUAL', requestedById: actor.id },
        });
        await recordAudit(db, {
          action: 'backup.requested',
          entityType: 'Backup',
          entityId: created.id,
          entityLabel: 'database backup',
          scope: 'TECHNICAL',
        });
        return created;
      });
    } catch (error) {
      await lock.end().catch(() => {});
      throw error;
    }
    this.current = this.execute(run).finally(() => lock.end().catch(() => {}));
    return { runId: run.id, status: run.status, startedAt: run.startedAt };
  }

  /** backup:run from a terminal: waits for the result. */
  async runFromTerminal() {
    const lock = await this.lock();
    if (!lock) throw new Error('A backup is already running');
    try {
      await this.closeInterrupted();
      const run = await this.prisma.backupRun.create({
        data: { trigger: 'TERMINAL' },
      });
      return await this.execute(run);
    } finally {
      await lock.end().catch(() => {});
    }
  }

  /**
   * Called every minute: starts today's backup once it is due. The slot's
   * unique key lets exactly one server process run it. A failed day is not
   * retried automatically; the super admin is told and can press
   * "Back up now".
   */
  async runScheduled(now = new Date()) {
    const settings = runtimeSettings();
    if (!settings.backupEnabled) return 'off' as const;
    const config = backupConfig();
    // An unconfigured development machine stays quiet; a deployment is loud.
    if (config.problem && !deployedMode(process.env)) return 'off' as const;
    const { slot, dueAt } = scheduledSlot(now, settings);
    if (now < dueAt) return 'waiting' as const;
    if (await this.prisma.backupRun.findUnique({ where: { slot } }))
      return 'done' as const;
    const lock = await this.lock();
    if (!lock) return 'busy' as const;
    try {
      await this.closeInterrupted();
      let run: BackupRun;
      try {
        run = await this.prisma.backupRun.create({
          data: { trigger: 'SCHEDULED', slot },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        )
          return 'done' as const;
        throw error;
      }
      const run$ = this.execute(run);
      this.current = run$;
      await run$;
      return 'ran' as const;
    } finally {
      await lock.end().catch(() => {});
    }
  }

  /** Dump → encrypt → measure → store, then record and tell the super admin. */
  private async execute(run: BackupRun): Promise<BackupRun> {
    const config = backupConfig();
    let dump: ReturnType<typeof startDump> | undefined;
    try {
      if (config.problem || !config.target || !config.key)
        throw new Error(config.problem ?? 'Backups are not configured');
      if (!this.dumpCommand) {
        const check = await this.toolCheck(config.tools);
        if (!check.ok) throw new Error(check.message);
      }
      const tier = backupTier(
        run.startedAt,
        runtimeSettings().businessTimezone,
      );
      const objectName = backupObjectName(tier, run.startedAt, run.id);
      await this.prisma.backupRun.update({
        where: { id: run.id },
        data: { tier, objectName, keyId: config.key.id },
      });
      const writer = backupWriter(config.target);
      dump = startDump(
        this.databaseUrl(),
        config.tools,
        this.dumpCommand ?? undefined,
      );
      const finished = dump.done;
      const measured = measureStream();
      await pipeline(
        dump.stdout,
        encryptStream(config.key, () => finished),
        measured.stream,
        writer.create(objectName, {
          keyId: config.key.id,
          run: String(run.id),
        }),
      );
      await finished;
      const { sizeBytes, sha256 } = measured.result();
      const saved = await this.prisma.backupRun.update({
        where: { id: run.id },
        data: {
          status: 'SUCCEEDED',
          finishedAt: new Date(),
          sizeBytes: BigInt(sizeBytes),
          sha256,
        },
      });
      this.logger.log({
        msg: 'Database backup succeeded',
        runId: run.id,
        objectName,
        sizeBytes,
      });
      if (writer.prune)
        await writer
          .prune(new Date())
          .catch((error: unknown) =>
            this.logger.warn({ msg: 'Could not prune local backups', error }),
          );
      await this.emailSuccess(saved);
      return saved;
    } catch (error) {
      dump?.kill();
      const message = failureText(error);
      this.logger.error({
        msg: 'Database backup failed',
        runId: run.id,
        error: message,
      });
      const saved = await this.prisma.backupRun.update({
        where: { id: run.id },
        data: { status: 'FAILED', finishedAt: new Date(), error: message },
      });
      await this.notifyFailure().catch((notifyError: unknown) =>
        this.logger.error({
          msg: 'Could not tell the super admin about the failed backup',
          error: notifyError,
        }),
      );
      return saved;
    }
  }

  private superAdmins() {
    return this.prisma.user.findMany({
      where: {
        role: UserRole.SUPER_ADMIN,
        status: 'ACTIVE',
        activatedAt: { not: null },
      },
      select: { id: true, email: true },
    });
  }

  /** In the app, and always emailed through the outbox (with retries). */
  private async notifyFailure() {
    const admins = await this.superAdmins();
    if (!admins.length) return;
    await this.prisma.$transaction((db) =>
      notify(
        db,
        admins.map((admin) => admin.id),
        { type: 'BACKUP_FAILED', actorUserId: null },
      ),
    );
  }

  /** A short status email; a failure to send is logged, not retried. */
  private async emailSuccess(run: BackupRun) {
    if (
      !this.mail ||
      !run.finishedAt ||
      !run.objectName ||
      run.sizeBytes === null
    )
      return;
    try {
      const appUrl = mailConfig().url;
      const { subject, content } = backupSucceededEmail({
        finishedAt: run.finishedAt,
        sizeBytes: Number(run.sizeBytes),
        objectName: run.objectName,
        appUrl,
      });
      for (const admin of await this.superAdmins())
        await this.mail.sendNotification(admin.email, subject, content);
    } catch (error) {
      this.logger.warn({
        msg: 'Backup status email failed',
        error: failureText(error),
      });
    }
  }

  /** The "Database backup" section of the system health page. */
  async status(now = new Date()) {
    const config = backupConfig();
    const settings = runtimeSettings();
    const since = retainedSince(now);
    const { slot } = scheduledSlot(now, settings);
    const [lastSuccess, lastRun, lastVerified, retained, today, tools] =
      await Promise.all([
        this.prisma.backupRun.findFirst({
          where: { status: 'SUCCEEDED' },
          orderBy: { finishedAt: 'desc' },
        }),
        this.prisma.backupRun.findFirst({ orderBy: { id: 'desc' } }),
        this.prisma.backupRun.findFirst({
          where: { verifiedAt: { not: null } },
          orderBy: { verifiedAt: 'desc' },
        }),
        this.prisma.backupRun.findMany({
          where: {
            status: 'SUCCEEDED',
            OR: [
              { tier: 'DAILY', finishedAt: { gte: since.DAILY } },
              { tier: 'WEEKLY', finishedAt: { gte: since.WEEKLY } },
            ],
          },
          select: { sizeBytes: true },
        }),
        this.prisma.backupRun.findUnique({ where: { slot } }),
        this.toolCheck(config.tools),
      ]);
    const latestSize =
      lastSuccess?.sizeBytes !== undefined && lastSuccess?.sizeBytes !== null
        ? Number(lastSuccess.sizeBytes)
        : null;
    const stale =
      !lastSuccess?.finishedAt ||
      now.getTime() - lastSuccess.finishedAt.getTime() > BACKUP_STALE_AFTER_MS;
    const running = lastRun?.status === 'RUNNING';
    const lastFailed = lastRun?.status === 'FAILED';
    const problem = config.problem ?? (tools.ok ? null : tools.message);
    return {
      configured: !config.problem,
      problem,
      target: describeTarget(config.target),
      enabled: settings.backupEnabled,
      timeMinute: settings.backupTimeMinute,
      timezone: settings.businessTimezone,
      keyId: config.key?.id ?? null,
      alert: Boolean(problem) || stale || lastFailed,
      stale,
      running,
      // An unconfigured development machine never runs it (see
      // runScheduled), so there is no next run to show (QA m22: it said "now").
      nextRunAt:
        config.problem && !deployedMode(process.env)
          ? null
          : nextBackupAt(now, settings, Boolean(today)),
      lastSuccess: lastSuccess && {
        id: lastSuccess.id,
        finishedAt: lastSuccess.finishedAt,
        sizeBytes: latestSize,
        objectName: lastSuccess.objectName,
        sha256: lastSuccess.sha256,
      },
      lastRun: lastRun && {
        id: lastRun.id,
        trigger: lastRun.trigger,
        status: lastRun.status,
        startedAt: lastRun.startedAt,
        finishedAt: lastRun.finishedAt,
        error: lastRun.error,
      },
      lastVerify: lastVerified && {
        runId: lastVerified.id,
        objectName: lastVerified.objectName,
        verifiedAt: lastVerified.verifiedAt,
        ok: lastVerified.verifyOk,
        message: lastVerified.verifyMessage,
      },
      tools,
      storage: storageEstimate(
        retained.map((row) => Number(row.sizeBytes ?? 0)),
        latestSize,
      ),
    };
  }
}
