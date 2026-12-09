import { Storage } from '@google-cloud/storage';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { copyFile, readdir, rename, stat, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { zonedParts } from '../tickets/sla';
import type { BackupTarget } from './backup.config';

export type BackupTierName = 'DAILY' | 'WEEKLY';

/** Days each prefix is kept: the bucket's lifecycle rules, and local pruning. */
export const RETENTION_DAYS: Record<BackupTierName, number> = {
  DAILY: 7,
  WEEKLY: 28,
};
const DAY_MS = 24 * 60 * 60 * 1000;

/** Sunday (business time) goes to weekly/, every other day to daily/. */
export function backupTier(at: Date, timezone: string): BackupTierName {
  return zonedParts(at, timezone).weekday === 7 ? 'WEEKLY' : 'DAILY';
}

/** e.g. daily/2026-12-10T020000Z-run42.dump.enc */
export function backupObjectName(
  tier: BackupTierName,
  at: Date,
  runId: number,
) {
  const stamp = at
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
  const pretty = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}${stamp.slice(8)}`;
  return `${tier.toLowerCase()}/${pretty}-run${runId}.dump.enc`;
}

const OBJECT_NAME = /^(daily|weekly)\/[0-9TZ-]+-run\d+\.dump\.enc$/;
export function validObjectName(name: string) {
  return OBJECT_NAME.test(name);
}

export type StoredBackup = { name: string; sizeBytes: number; createdAt: Date };

/** Write side, used by the server: can only create new objects. */
export interface BackupWriter {
  /** A stream for a new object; fails rather than overwrite. */
  create(name: string, metadata: Record<string, string>): Writable;
  /** Local folders have no lifecycle rules: delete what the bucket would. */
  prune?(now: Date): Promise<number>;
}

/** Read side, used only by terminal commands with the operator's credentials. */
export interface BackupReader {
  list(): Promise<StoredBackup[]>;
  download(name: string, destination: string): Promise<void>;
}

class GcsBackupStore implements BackupWriter, BackupReader {
  constructor(
    private readonly storage: Storage,
    private readonly bucket: string,
  ) {}

  create(name: string, metadata: Record<string, string>) {
    if (!validObjectName(name)) throw new Error('Invalid backup object name');
    // objectCreator can't overwrite; ifGenerationMatch 0 says so explicitly.
    return this.storage
      .bucket(this.bucket)
      .file(name)
      .createWriteStream({
        resumable: true,
        validation: 'crc32c',
        metadata: { contentType: 'application/octet-stream', metadata },
        preconditionOpts: { ifGenerationMatch: 0 },
      });
  }

  async list() {
    const [files] = await this.storage.bucket(this.bucket).getFiles();
    return files
      .filter((file) => validObjectName(file.name))
      .map((file) => ({
        name: file.name,
        sizeBytes: Number(file.metadata.size ?? 0),
        createdAt: new Date(file.metadata.timeCreated ?? 0),
      }))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async download(name: string, destination: string) {
    if (!validObjectName(name)) throw new Error('Invalid backup object name');
    await this.storage
      .bucket(this.bucket)
      .file(name)
      .download({ destination, validation: 'crc32c' });
  }
}

class LocalBackupStore implements BackupWriter, BackupReader {
  constructor(private readonly directory: string) {}

  private path(name: string) {
    if (!validObjectName(name)) throw new Error('Invalid backup object name');
    return join(this.directory, ...name.split('/'));
  }

  create(name: string) {
    const final = this.path(name);
    const partial = `${final}.partial`;
    mkdirSync(dirname(final), { recursive: true });
    const file = createWriteStream(partial, { flags: 'wx', mode: 0o600 });
    const closed = new Promise<void>((resolve) => file.once('close', resolve));
    let renamed = false;
    return new Writable({
      write(chunk: Buffer, _encoding, callback) {
        file.write(chunk, (error) => callback(error ?? undefined));
      },
      final(callback) {
        file.end();
        closed
          .then(async () => {
            // Never replace an existing backup, as in the bucket.
            if (existsSync(final))
              throw new Error('A backup with this name already exists');
            await rename(partial, final);
            renamed = true;
          })
          .then(() => callback(), callback);
      },
      destroy(error, callback) {
        if (!file.closed) file.destroy();
        void closed
          .then(() => (renamed ? undefined : unlink(partial).catch(() => {})))
          .then(() => callback(error));
      },
    });
  }

  async prune(now: Date) {
    let removed = 0;
    for (const tier of ['DAILY', 'WEEKLY'] as const) {
      const folder = join(this.directory, tier.toLowerCase());
      const names = await readdir(folder).catch(() => [] as string[]);
      for (const name of names) {
        const path = join(folder, name);
        const info = await stat(path).catch(() => null);
        if (!info?.isFile()) continue;
        // Leftovers from an interrupted run go too, after a day.
        const days = name.endsWith('.partial') ? 1 : RETENTION_DAYS[tier];
        if (now.getTime() - info.mtime.getTime() >= days * DAY_MS) {
          await unlink(path).catch(() => {});
          removed++;
        }
      }
    }
    return removed;
  }

  async list() {
    const found: StoredBackup[] = [];
    for (const tier of ['daily', 'weekly']) {
      const names = await readdir(join(this.directory, tier)).catch(
        () => [] as string[],
      );
      for (const file of names) {
        const name = `${tier}/${file}`;
        if (!validObjectName(name)) continue;
        const info = await stat(this.path(name));
        found.push({ name, sizeBytes: info.size, createdAt: info.mtime });
      }
    }
    return found.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async download(name: string, destination: string) {
    await copyFile(this.path(name), destination);
  }
}

/** The server's writer: Application Default Credentials, create-only role. */
export function backupWriter(target: BackupTarget): BackupWriter {
  return target.kind === 'local'
    ? new LocalBackupStore(target.directory)
    : new GcsBackupStore(
        new Storage(target.projectId ? { projectId: target.projectId } : {}),
        target.bucket,
      );
}

/**
 * The operator's reader. With --credentials a key file is used for this
 * command only; otherwise the operator's own Application Default Credentials
 * (gcloud auth application-default login). Nothing is stored.
 */
export function backupReader(
  target: BackupTarget,
  credentialsFile?: string,
): BackupReader {
  if (target.kind === 'local') return new LocalBackupStore(target.directory);
  return new GcsBackupStore(
    new Storage({
      ...(target.projectId ? { projectId: target.projectId } : {}),
      ...(credentialsFile ? { keyFilename: credentialsFile } : {}),
    }),
    target.bucket,
  );
}
