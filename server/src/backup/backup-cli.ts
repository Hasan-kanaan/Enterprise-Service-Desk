/**
 * Terminal-only backup commands; there are no API routes for these.
 *
 *   backup:run
 *   backup:list    [--credentials <key file>]
 *   backup:restore --object <name> --target <empty database URL> [--credentials <key file>]
 *   backup:verify  [--credentials <key file>] [--admin-url <server URL with CREATEDB>]
 *
 * list, restore and verify read the backup bucket, which the server itself
 * can't: pass a key file with --credentials, or sign in first with
 * `gcloud auth application-default login`. Nothing is stored.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { SmtpMailProvider, type MailProvider } from '../auth/mail.provider';
import { PrismaService } from '../prisma/prisma.service';
import { backupConfig, backupKey } from './backup.config';
import { decryptFile, fileSha256 } from './backup-crypto';
import { formatBytes } from './backup-email';
import { backupReader, validObjectName } from './backup-store';
import { BackupService } from './backup.service';
import {
  errorMessage,
  pgClient,
  restoreDump,
  sameDatabase,
  userTableCount,
} from './pg-tools';

export type CliOptions = Record<string, string | undefined>;
type Output = (line: string) => void;

export function parseArgs(argv: string[]) {
  const [command, ...rest] = argv;
  const options: CliOptions = {};
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    if (!flag.startsWith('--')) throw new Error(`Unexpected argument: ${flag}`);
    const value = rest[i + 1];
    if (value === undefined || value.startsWith('--'))
      throw new Error(`${flag} needs a value`);
    options[flag.slice(2)] = value;
    i++;
  }
  return { command, options };
}

function targetOrThrow() {
  const config = backupConfig();
  if (!config.target)
    throw new Error(config.problem ?? 'Backups are not configured');
  return config;
}

/** Recorded runs by object name; empty when the database can't be reached. */
async function recordedRuns(prisma: PrismaService | null) {
  if (!prisma) return new Map<string, { id: number; sha256: string | null }>();
  try {
    const rows = await prisma.backupRun.findMany({
      where: { status: 'SUCCEEDED', objectName: { not: null } },
      select: { id: true, objectName: true, sha256: true },
    });
    return new Map(rows.map((row) => [row.objectName!, row]));
  } catch {
    return new Map<string, { id: number; sha256: string | null }>();
  }
}

/** Downloads, checks and decrypts a backup into a private temporary folder. */
async function fetchDecrypted(
  objectName: string,
  options: CliOptions,
  prisma: PrismaService | null,
  out: Output,
) {
  if (!validObjectName(objectName))
    throw new Error('That is not a backup object name (see backup:list)');
  const config = targetOrThrow();
  const key = backupKey();
  const folder = await mkdtemp(join(tmpdir(), 'esd-restore-'));
  const encrypted = join(folder, 'backup.enc');
  const dump = join(folder, 'backup.dump');
  try {
    out(`Downloading ${objectName}...`);
    await backupReader(config.target!, options.credentials).download(
      objectName,
      encrypted,
    );
    const sha256 = await fileSha256(encrypted);
    const recorded = (await recordedRuns(prisma)).get(objectName);
    if (recorded?.sha256 && recorded.sha256 !== sha256)
      throw new Error(
        'The downloaded file does not match the SHA-256 recorded when it was made',
      );
    out(
      recorded
        ? 'SHA-256 matches the recorded backup.'
        : 'No record of this backup in the database; relying on the encryption integrity check.',
    );
    await decryptFile(encrypted, dump, key);
    out('Decrypted and integrity-checked.');
    await rm(encrypted, { force: true });
    return { folder, dump, runId: recorded?.id ?? null };
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}

export async function listCommand(
  options: CliOptions,
  prisma: PrismaService | null,
  out: Output,
) {
  const config = targetOrThrow();
  const objects = await backupReader(
    config.target!,
    options.credentials,
  ).list();
  const recorded = await recordedRuns(prisma);
  if (!objects.length) out('No backups found.');
  for (const object of objects) {
    const run = recorded.get(object.name);
    out(
      `${object.name}  ${formatBytes(object.sizeBytes)}  ${object.createdAt.toISOString()}  ${run ? `run ${run.id}` : 'not recorded'}`,
    );
  }
  return objects;
}

export async function restoreCommand(
  options: CliOptions,
  prisma: PrismaService | null,
  out: Output,
) {
  const objectName = options.object;
  const target = options.target;
  if (!objectName || !target)
    throw new Error(
      'Usage: backup:restore --object <name> --target <empty database URL>',
    );
  const live = process.env.DATABASE_URL;
  if (live && sameDatabase(live, target))
    throw new Error(
      'Refusing to restore into the live database (DATABASE_URL). Restore into a new, empty database.',
    );
  const tables = await userTableCount(target);
  if (tables > 0)
    throw new Error(
      `The target database is not empty (${tables} tables). Restore into a new, empty database.`,
    );
  const { folder, dump } = await fetchDecrypted(
    objectName,
    options,
    prisma,
    out,
  );
  try {
    out('Restoring with pg_restore...');
    await restoreDump(dump, target, backupConfig().tools);
    out('Restore finished.');
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Tables that always have rows in a set-up system. */
export const VERIFY_TABLES = [
  'User',
  'SystemSettings',
  'AuditEvent',
  '_prisma_migrations',
] as const;

export async function verifyCommand(
  options: CliOptions,
  prisma: PrismaService,
  out: Output,
) {
  const latest = await prisma.backupRun.findFirst({
    where: { status: 'SUCCEEDED', objectName: { not: null } },
    orderBy: { finishedAt: 'desc' },
  });
  if (!latest?.objectName)
    throw new Error('No successful backup to verify yet');
  out(`Verifying ${latest.objectName} (run ${latest.id})`);
  const adminUrl = options['admin-url'] ?? process.env.DATABASE_URL!;
  const name = `esd_verify_${randomBytes(6).toString('hex')}`;
  const tempUrl = new URL(adminUrl);
  tempUrl.pathname = `/${name}`;
  const admin = pgClient(adminUrl);
  await admin.connect();
  let ok = false;
  let message: string;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    const { folder, dump } = await fetchDecrypted(
      latest.objectName,
      options,
      prisma,
      out,
    );
    try {
      await restoreDump(dump, tempUrl.toString(), backupConfig().tools);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
    const restored = pgClient(tempUrl.toString());
    await restored.connect();
    const counts: Record<string, number> = {};
    try {
      for (const table of [...VERIFY_TABLES, 'Ticket'])
        counts[table] = Number(
          (
            await restored.query<{ count: string }>(
              `SELECT count(*) AS count FROM "${table}"`,
            )
          ).rows[0].count,
        );
    } finally {
      await restored.end();
    }
    const empty = VERIFY_TABLES.filter((table) => !counts[table]);
    ok = empty.length === 0;
    const summary = Object.entries(counts)
      .map(([table, count]) => `${table} ${count}`)
      .join(', ');
    message = ok
      ? `Restored and checked: ${summary}`
      : `Restored, but empty: ${empty.join(', ')} (${summary})`;
  } catch (error) {
    message = `Verify failed: ${errorMessage(error)}`;
  } finally {
    if (created)
      await admin
        .query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
        .catch(() =>
          out(
            `Could not drop the temporary database ${name}; drop it by hand.`,
          ),
        );
    await admin.end();
  }
  message = message.slice(0, 500);
  await prisma.backupRun.update({
    where: { id: latest.id },
    data: { verifiedAt: new Date(), verifyOk: ok, verifyMessage: message },
  });
  out(message);
  return { ok, message, runId: latest.id };
}

export async function runCommand(
  prisma: PrismaService,
  mail: MailProvider | undefined,
  out: Output,
) {
  const run = await new BackupService(prisma, mail).runFromTerminal();
  if (run.status !== 'SUCCEEDED')
    throw new Error(`Backup failed: ${run.error ?? 'unknown error'}`);
  out(
    `Backup ${run.id} stored as ${run.objectName} (${formatBytes(Number(run.sizeBytes))}, SHA-256 ${run.sha256})`,
  );
  return run;
}

async function main() {
  Logger.overrideLogger(['error', 'warn']);
  const out: Output = (line) => console.log(line);
  const { command, options } = parseArgs(process.argv.slice(2));
  const prisma = new PrismaService();
  try {
    switch (command) {
      case 'run': {
        let mail: MailProvider | undefined;
        try {
          mail = new SmtpMailProvider();
        } catch {
          out('Mail is not configured; no status email will be sent.');
        }
        await runCommand(prisma, mail, out);
        break;
      }
      case 'list':
        await listCommand(options, prisma, out);
        break;
      case 'restore':
        await restoreCommand(options, prisma, out);
        break;
      case 'verify': {
        const result = await verifyCommand(options, prisma, out);
        if (!result.ok) process.exitCode = 1;
        break;
      }
      default:
        throw new Error('Commands: run, list, restore, verify');
    }
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

if (require.main === module)
  main().catch((error: unknown) => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  });
