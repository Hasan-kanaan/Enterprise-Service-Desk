import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { backupConfig, backupKey } from './backup.config';
import {
  backupFileKeyId,
  decryptFile,
  encryptStream,
  fileSha256,
  measureStream,
} from './backup-crypto';
import {
  BACKUP_STEADY_OBJECTS,
  BACKUP_WARN_BYTES,
  nextBackupAt,
  scheduledSlot,
  storageEstimate,
} from './backup-schedule';
import {
  backupObjectName,
  backupReader,
  backupTier,
  backupWriter,
  validObjectName,
} from './backup-store';
import { parseArgs } from './backup-cli';
import {
  compareVersions,
  databaseIdentity,
  parseServerVersion,
  parseToolVersion,
  pgEnvironment,
  sameDatabase,
  startDump,
  toolCommand,
  toolConnection,
} from './pg-tools';

const key = { id: 'test-1', bytes: randomBytes(32) };
const env = (extra: Record<string, string>) =>
  ({
    BACKUP_ENCRYPTION_KEY: key.bytes.toString('base64'),
    BACKUP_ENCRYPTION_KEY_ID: key.id,
    ...extra,
  }) as NodeJS.ProcessEnv;

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'esd-backup-spec-'));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

async function encryptToFile(
  plain: Buffer,
  path: string,
  beforeEnd?: () => Promise<void>,
) {
  const measured = measureStream();
  await pipeline(
    Readable.from([plain.subarray(0, 10), plain.subarray(10)]),
    encryptStream(key, beforeEnd),
    measured.stream,
    (await import('node:fs')).createWriteStream(path),
  );
  return measured.result();
}

describe('backup encryption', () => {
  it('round-trips, records size and SHA-256 of the stored bytes, and names its key', async () => {
    const plain = randomBytes(100_000);
    const enc = join(folder, 'b.enc');
    const { sizeBytes, sha256 } = await encryptToFile(plain, enc);
    const stored = await readFile(enc);
    expect(sizeBytes).toBe(stored.length);
    expect(sha256).toBe(await fileSha256(enc));
    expect(stored.includes(plain.subarray(0, 64))).toBe(false);
    expect(await backupFileKeyId(enc)).toBe('test-1');
    await decryptFile(enc, join(folder, 'b.dump'), key);
    expect((await readFile(join(folder, 'b.dump'))).equals(plain)).toBe(true);
  });

  it('refuses a damaged file, a swapped header and the wrong key', async () => {
    const enc = join(folder, 'b.enc');
    await encryptToFile(randomBytes(5000), enc);
    const bytes = await readFile(enc);
    const damaged = Buffer.from(bytes);
    damaged[damaged.length - 100] ^= 1;
    await writeFile(join(folder, 'damaged.enc'), damaged);
    await expect(
      decryptFile(join(folder, 'damaged.enc'), join(folder, 'x'), key),
    ).rejects.toThrow(/integrity check/);
    await expect(
      decryptFile(enc, join(folder, 'y'), {
        id: 'test-1',
        bytes: randomBytes(32),
      }),
    ).rejects.toThrow(/integrity check/);
    await expect(
      decryptFile(enc, join(folder, 'z'), { id: 'other', bytes: key.bytes }),
    ).rejects.toThrow(/encrypted with key "test-1"/);
    await writeFile(
      join(folder, 'junk.enc'),
      Buffer.from('not a backup at all'),
    );
    await expect(
      decryptFile(join(folder, 'junk.enc'), join(folder, 'w'), key),
    ).rejects.toThrow(/Not a service desk backup/);
  });

  it('fails instead of finishing when the dump reports an error at the end', async () => {
    await expect(
      encryptToFile(randomBytes(100), join(folder, 'b.enc'), () =>
        Promise.reject(new Error('pg_dump failed')),
      ),
    ).rejects.toThrow('pg_dump failed');
  });
});

describe('backup configuration', () => {
  it('validates the key and its ID', () => {
    expect(backupKey(env({})).id).toBe('test-1');
    expect(() => backupKey({})).toThrow(/not set/);
    expect(() =>
      backupKey(
        env({ BACKUP_ENCRYPTION_KEY: randomBytes(16).toString('base64') }),
      ),
    ).toThrow(/32 random bytes/);
    expect(() =>
      backupKey(env({ BACKUP_ENCRYPTION_KEY_ID: 'bad id!' })),
    ).toThrow(/KEY_ID/);
  });

  it('uses a separate bucket, a local folder in development, or reports why not', () => {
    expect(
      backupConfig(env({ BACKUP_GCS_BUCKET: 'esd-backups' })),
    ).toMatchObject({
      target: { kind: 'gcs', bucket: 'esd-backups' },
      problem: null,
    });
    expect(
      backupConfig(
        env({
          BACKUP_GCS_BUCKET: 'shared',
          GCS_BUCKET_NAME: 'shared',
          STORAGE_PROVIDER: 'gcs',
        }),
      ).problem,
    ).toMatch(/separate bucket/);
    expect(backupConfig(env({ STORAGE_PROVIDER: 'gcs' })).problem).toMatch(
      /BACKUP_GCS_BUCKET is not set/,
    );
    expect(backupConfig(env({})).target).toMatchObject({ kind: 'local' });
    expect(backupConfig({}).problem).toMatch(/BACKUP_ENCRYPTION_KEY/);
    expect(backupConfig(env({ PG_BIN_DIR: 'C:\\pg\\bin' })).tools.binDir).toBe(
      'C:\\pg\\bin',
    );
  });
});

describe('backup schedule and naming', () => {
  const settings = {
    backupEnabled: true,
    backupTimeMinute: 120,
    businessTimezone: 'Asia/Amman',
  };

  it("finds today's slot in business time and the next run", () => {
    // 2026-12-09 23:30 UTC is already 2026-12-10 in Amman (UTC+3).
    const now = new Date('2026-12-09T23:30:00Z');
    const { slot, dueAt } = scheduledSlot(now, settings);
    expect(slot).toBe('2026-12-10');
    expect(dueAt.toISOString()).toBe('2026-12-09T23:00:00.000Z');
    expect(nextBackupAt(now, settings, false)).toEqual(now);
    expect(nextBackupAt(now, settings, true)?.toISOString()).toBe(
      '2026-12-10T23:00:00.000Z',
    );
    expect(
      nextBackupAt(
        new Date('2026-12-09T22:00:00Z'),
        settings,
        false,
      )?.toISOString(),
    ).toBe('2026-12-09T23:00:00.000Z');
    expect(
      nextBackupAt(now, { ...settings, backupEnabled: false }, false),
    ).toBeNull();
  });

  it('sends Sunday to weekly/ and other days to daily/', () => {
    expect(backupTier(new Date('2026-12-13T10:00:00Z'), 'UTC')).toBe('WEEKLY');
    expect(backupTier(new Date('2026-12-14T10:00:00Z'), 'UTC')).toBe('DAILY');
    // Saturday 22:00 UTC is already Sunday in Amman.
    expect(backupTier(new Date('2026-12-12T22:00:00Z'), 'Asia/Amman')).toBe(
      'WEEKLY',
    );
    const name = backupObjectName(
      'DAILY',
      new Date('2026-12-10T02:00:05.123Z'),
      42,
    );
    expect(name).toBe('daily/2026-12-10T020005Z-run42.dump.enc');
    expect(validObjectName(name)).toBe(true);
    expect(validObjectName('../etc/passwd')).toBe(false);
    expect(validObjectName('monthly/2026-12-10T020005Z-run42.dump.enc')).toBe(
      false,
    );
  });

  it('estimates storage and warns before 4 GB', () => {
    const mb = 1024 ** 2;
    const small = storageEstimate([mb, mb], mb);
    expect(small).toMatchObject({
      retainedBytes: 2 * mb,
      retainedCount: 2,
      projectedBytes: BACKUP_STEADY_OBJECTS * mb,
      fitInLimit: 5120,
      warning: false,
    });
    const big = storageEstimate([400 * mb], 400 * mb);
    expect(big.projectedBytes).toBeGreaterThan(BACKUP_WARN_BYTES);
    expect(big.warning).toBe(true);
    expect(storageEstimate([], null)).toMatchObject({
      fitInLimit: null,
      warning: false,
    });
  });
});

describe('pg tools', () => {
  it('runs inside the database container with only variable names on the command line', () => {
    const tools = { binDir: null, container: 'enterprise-service-desk-db' };
    const connection = toolConnection(
      'postgresql://desk:s3cret%21@127.0.0.1:5433/esd_test?schema=public',
      tools,
    );
    // Inside the container, localhost is the database on its own port.
    expect(connection).toMatchObject({
      PGHOST: '127.0.0.1',
      PGPORT: '5432',
      PGDATABASE: 'esd_test',
      PGPASSWORD: 's3cret!',
    });
    const { command, args, env } = toolCommand(
      'pg_dump',
      tools,
      ['--format=custom'],
      connection,
    );
    expect(command).toBe('docker');
    expect(args.slice(0, 2)).toEqual(['exec', '-i']);
    expect(args).toContain('-e');
    expect(args).toContain('PGPASSWORD');
    expect(args.slice(-3)).toEqual([
      'enterprise-service-desk-db',
      'pg_dump',
      '--format=custom',
    ]);
    // Before the container name: only "-e NAME" pairs, never a value.
    expect(args.slice(2, -3).join(' ')).toMatch(/^(-e PG[A-Z_]+ ?)+$/);
    expect(args.join(' ')).not.toMatch(/s3cret|esd_test|5433|PGPASSWORD=/);
    expect(env.PGPASSWORD).toBe('s3cret!');
    // A remote host stays as it is; without a container nothing is rewritten.
    expect(
      toolConnection('postgresql://u:p@db.internal:6543/esd', tools),
    ).toMatchObject({ PGHOST: 'db.internal', PGPORT: '6543' });
    expect(
      toolConnection('postgresql://u:p@localhost:5433/esd', {
        binDir: null,
        container: null,
      }),
    ).toMatchObject({ PGHOST: 'localhost', PGPORT: '5433' });
    expect(() =>
      toolCommand('pg_dump', { binDir: null, container: 'x; rm -rf /' }, []),
    ).toThrow(/not a valid container name/);
    expect(
      toolCommand('pg_restore', { binDir: 'C:\\pg\\bin', container: null }, [])
        .command,
    ).toMatch(/pg_restore(\.exe)?$/);
  });

  it('reads PG_DOCKER_CONTAINER and refuses an invalid name', () => {
    expect(
      backupConfig(env({ PG_DOCKER_CONTAINER: 'enterprise-service-desk-db' }))
        .tools,
    ).toEqual({ binDir: null, container: 'enterprise-service-desk-db' });
    const bad = backupConfig(env({ PG_DOCKER_CONTAINER: '--privileged' }));
    expect(bad.tools.container).toBeNull();
    expect(bad.problem).toMatch(/PG_DOCKER_CONTAINER/);
  });

  it('passes the password through the environment, never arguments', () => {
    expect(
      pgEnvironment(
        'postgresql://desk:p%40ss@db.internal:6543/esd?schema=public&sslmode=require',
      ),
    ).toMatchObject({
      PGHOST: 'db.internal',
      PGPORT: '6543',
      PGUSER: 'desk',
      PGPASSWORD: 'p@ss',
      PGDATABASE: 'esd',
      PGSSLMODE: 'require',
    });
    expect(() => pgEnvironment('mysql://x@y/z')).toThrow();
  });

  it('recognises the live database however it is spelled', () => {
    const live = 'postgresql://a:b@localhost:5432/esd?schema=public';
    expect(sameDatabase(live, 'postgres://other:pw@127.0.0.1/esd')).toBe(true);
    expect(
      sameDatabase(live, 'postgresql://a:b@localhost:5432/esd_restore'),
    ).toBe(false);
    expect(sameDatabase(live, 'postgresql://a:b@db2:5432/esd')).toBe(false);
    expect(databaseIdentity('postgresql://u@[::1]:5433/x')).toBe(
      'localhost:5433/x',
    );
  });

  it('compares pg_dump with the database version', () => {
    expect(
      parseToolVersion('pg_dump (PostgreSQL) 17.12 (Debian 17.12-1.pgdg12+1)'),
    ).toEqual({
      text: '17.12',
      major: 17,
    });
    expect(parseToolVersion('pg_dump (PostgreSQL) 18beta1')).toMatchObject({
      major: 18,
    });
    expect(parseServerVersion('170012')).toEqual({ text: '17.12', major: 17 });
    expect(
      compareVersions({ text: '17.7', major: 17 }, { text: '17.12', major: 17 })
        .ok,
    ).toBe(true);
    expect(
      compareVersions({ text: '18.1', major: 18 }, { text: '17.12', major: 17 })
        .ok,
    ).toBe(true);
    expect(
      compareVersions(
        { text: '16.4', major: 16 },
        { text: '17.12', major: 17 },
      ),
    ).toMatchObject({ ok: false });
    expect(
      compareVersions({ text: '16.4', major: 16 }, { text: '17.12', major: 17 })
        .message,
    ).toMatch(/older than the database/);
    expect(compareVersions(null, { text: '17.12', major: 17 }).message).toMatch(
      /PG_BIN_DIR/,
    );
  });
});

describe('local backup folder', () => {
  const target = () => ({ kind: 'local' as const, directory: folder });

  it('creates, lists and copies backups, and never overwrites one', async () => {
    const name = 'daily/2026-12-10T020000Z-run1.dump.enc';
    await pipeline(
      Readable.from([Buffer.from('abc')]),
      backupWriter(target()).create(name, {}),
    );
    expect(
      await readFile(
        join(folder, 'daily', '2026-12-10T020000Z-run1.dump.enc'),
        'utf8',
      ),
    ).toBe('abc');
    await expect(
      pipeline(
        Readable.from([Buffer.from('new')]),
        backupWriter(target()).create(name, {}),
      ),
    ).rejects.toThrow();
    expect(
      await readFile(
        join(folder, 'daily', '2026-12-10T020000Z-run1.dump.enc'),
        'utf8',
      ),
    ).toBe('abc');
    const reader = backupReader(target());
    expect((await reader.list()).map((item) => item.name)).toEqual([name]);
    await reader.download(name, join(folder, 'copy'));
    expect(await readFile(join(folder, 'copy'), 'utf8')).toBe('abc');
  });

  it('leaves nothing behind when the stream fails', async () => {
    const name = 'daily/2026-12-10T020000Z-run2.dump.enc';
    const failing = new Readable({
      read() {
        this.push(Buffer.from('partial'));
        this.destroy(new Error('dump broke'));
      },
    });
    await expect(
      pipeline(failing, backupWriter(target()).create(name, {})),
    ).rejects.toThrow('dump broke');
    expect(await readdir(join(folder, 'daily'))).toEqual([]);
  });

  it('prunes like the bucket lifecycle rules: daily after 7 days, weekly after 28', async () => {
    const writer = backupWriter(target());
    const now = new Date('2026-12-30T12:00:00Z');
    const day = 24 * 60 * 60 * 1000;
    const files = {
      'daily/2026-12-22T020000Z-run1.dump.enc': 8,
      'daily/2026-12-24T020000Z-run2.dump.enc': 6,
      'weekly/2026-12-01T020000Z-run3.dump.enc': 29,
      'weekly/2026-12-06T020000Z-run4.dump.enc': 24,
    };
    for (const [name, age] of Object.entries(files)) {
      await pipeline(
        Readable.from([Buffer.from('x')]),
        writer.create(name, {}),
      );
      const when = new Date(now.getTime() - age * day);
      await utimes(join(folder, ...name.split('/')), when, when);
    }
    expect(await writer.prune!(now)).toBe(2);
    expect(
      (await backupReader(target()).list()).map((item) => item.name).sort(),
    ).toEqual([
      'daily/2026-12-24T020000Z-run2.dump.enc',
      'weekly/2026-12-06T020000Z-run4.dump.enc',
    ]);
  });
});

describe('dump pipeline', () => {
  const node = process.execPath;
  const local = { binDir: null, container: null };

  it('streams a dump through encryption into the store', async () => {
    const name = 'daily/2026-12-10T020000Z-run9.dump.enc';
    const dump = startDump('postgresql://u:secret@localhost/db', local, {
      command: node,
      args: [
        '-e',
        "process.stdout.write('PGDMP' + process.env.PGDATABASE + (process.env.PGPASSWORD === 'secret' ? '-env' : '-none'))",
      ],
    });
    const measured = measureStream();
    await pipeline(
      dump.stdout,
      encryptStream(key, () => dump.done),
      measured.stream,
      backupWriter({ kind: 'local', directory: folder }).create(name, {}),
    );
    const path = join(folder, ...name.split('/'));
    expect(measured.result().sha256).toBe(await fileSha256(path));
    await decryptFile(path, join(folder, 'out'), key);
    expect(await readFile(join(folder, 'out'), 'utf8')).toBe('PGDMPdb-env');
  });

  it('stores nothing when pg_dump exits with an error after writing', async () => {
    const name = 'daily/2026-12-10T020000Z-run10.dump.enc';
    const dump = startDump('postgresql://u@localhost/db', local, {
      command: node,
      args: [
        '-e',
        "process.stdout.write('half a dump'); process.stderr.write('pg_dump: error: connection lost\\n'); process.exit(1)",
      ],
    });
    await expect(
      pipeline(
        dump.stdout,
        encryptStream(key, () => dump.done),
        backupWriter({ kind: 'local', directory: folder }).create(name, {}),
      ),
    ).rejects.toThrow(
      /pg_dump failed \(exit code 1\): pg_dump: error: connection lost/,
    );
    expect(existsSync(join(folder, ...name.split('/')))).toBe(false);
    expect(await readdir(join(folder, 'daily'))).toEqual([]);
  });
});

describe('backup command arguments', () => {
  it('reads --flag value pairs and rejects stray arguments', () => {
    expect(
      parseArgs(['restore', '--object', 'daily/x', '--target', 'postgres://t']),
    ).toEqual({
      command: 'restore',
      options: { object: 'daily/x', target: 'postgres://t' },
    });
    expect(() => parseArgs(['restore', '--object'])).toThrow(/needs a value/);
    expect(() => parseArgs(['restore', 'oops'])).toThrow(/Unexpected argument/);
  });
});
