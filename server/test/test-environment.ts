import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

// The suites share one database: parallel workers hit serializable 409s and
// leave changed settings and queued emails behind. Refuse to run that way.
if (process.env.JEST_WORKER_ID && process.env.JEST_WORKER_ID !== '1')
  throw new Error(
    'E2E suites must run one at a time: use `pnpm test:e2e` (runs in band)',
  );

// Jest gives every test file its own copy of process.env, taken from the real
// one when the file starts. node:process loadEnvFile writes to the real one,
// so with several files in one process the first file saw none of server/.env
// and every later file saw all of it (Docling, Gemini, SMTP...), which broke
// app startup. Tests take only the test database URL from server/.env, into
// this file's own environment; development settings never reach them.
const serverEnvPath = resolve(__dirname, '../.env');
if (process.env.TEST_DATABASE_URL === undefined && existsSync(serverEnvPath)) {
  const fromFile = parseEnv(readFileSync(serverEnvPath, 'utf8'));
  if (fromFile.TEST_DATABASE_URL)
    process.env.TEST_DATABASE_URL = fromFile.TEST_DATABASE_URL;
  // Where pg_dump and pg_restore are is machine setup, not an app setting:
  // the backup suite needs it (a container locally, or a folder).
  for (const name of ['PG_DOCKER_CONTAINER', 'PG_BIN_DIR'] as const)
    if (process.env[name] === undefined && fromFile[name])
      process.env[name] = fromFile[name];
}

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl || !new URL(testUrl).pathname.endsWith('_test')) {
  throw new Error(
    'Set TEST_DATABASE_URL to a migrated PostgreSQL database whose name ends in _test',
  );
}
process.env.DATABASE_URL = testUrl;
if (process.env.TEST_VALKEY_URL)
  process.env.VALKEY_URL = process.env.TEST_VALKEY_URL;
else delete process.env.VALKEY_URL;
process.env.VALKEY_KEY_PREFIX = `test-${randomUUID()}`;
process.env.STORAGE_PROVIDER = 'local';
process.env.JOB_STARTUP_RUNS = 'off';
// Backup suites run backups themselves; the daily timer stays off in tests.
process.env.BACKUP_SCHEDULER = 'off';
// Retention and export suites run those passes themselves.
process.env.RETENTION_SCHEDULER = 'off';
process.env.DATA_EXPORT_WORKER = 'off';
// Tests use their own two-step sign-in key, never the development one.
process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 'mfa-test').toString(
  'base64',
);
process.env.MFA_ENCRYPTION_KEY_ID = 'test';
