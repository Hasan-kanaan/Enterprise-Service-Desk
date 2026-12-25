import { resolve } from 'node:path';
import { CONTAINER_NAME, type PgTools } from './pg-tools';

export type BackupTarget =
  | { kind: 'gcs'; bucket: string; projectId?: string }
  | { kind: 'local'; directory: string };

export type BackupKey = { id: string; bytes: Buffer };

export type BackupConfig = {
  /** Where backups go; null when nothing is configured. */
  target: BackupTarget | null;
  key: BackupKey | null;
  /** Where pg_dump and pg_restore run (PG_DOCKER_CONTAINER, PG_BIN_DIR, PATH). */
  tools: PgTools;
  /** Why backups can't run, in words for the health page; null when ready. */
  problem: string | null;
};

const BUCKET = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;
const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;

/** The encryption key from BACKUP_ENCRYPTION_KEY (32 bytes, base64). */
export function backupKey(env: NodeJS.ProcessEnv = process.env): BackupKey {
  const raw = env.BACKUP_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error('BACKUP_ENCRYPTION_KEY is not set');
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.length !== 32 || bytes.toString('base64') !== raw)
    throw new Error('BACKUP_ENCRYPTION_KEY must be 32 random bytes in base64');
  const id = env.BACKUP_ENCRYPTION_KEY_ID?.trim() ?? '';
  if (!KEY_ID.test(id))
    throw new Error(
      'BACKUP_ENCRYPTION_KEY_ID must be 1-32 letters, digits, dots, dashes or underscores',
    );
  return { id, bytes };
}

/**
 * Backups go to BACKUP_GCS_BUCKET when it is set (with Application Default
 * Credentials, like attachments), otherwise to a local folder while
 * attachments are stored locally too. Never throws: a problem is reported on
 * the health page and stops runs, not the server.
 */
export function backupConfig(
  env: NodeJS.ProcessEnv = process.env,
): BackupConfig {
  let target: BackupTarget | null = null;
  let problem: string | null = null;
  const container = env.PG_DOCKER_CONTAINER?.trim() || null;
  if (container && !CONTAINER_NAME.test(container))
    problem = 'PG_DOCKER_CONTAINER is not a valid container name';
  const tools: PgTools = {
    binDir: env.PG_BIN_DIR?.trim() || null,
    container: container && CONTAINER_NAME.test(container) ? container : null,
  };
  const bucket = env.BACKUP_GCS_BUCKET?.trim();
  if (bucket) {
    if (!BUCKET.test(bucket))
      problem ??= 'BACKUP_GCS_BUCKET is not a valid bucket name';
    else if (bucket === env.GCS_BUCKET_NAME?.trim())
      problem ??=
        'BACKUP_GCS_BUCKET must be a separate bucket from the attachments bucket';
    else {
      const projectId =
        env.BACKUP_GCS_PROJECT_ID?.trim() || env.GCS_PROJECT_ID?.trim();
      target = { kind: 'gcs', bucket, ...(projectId ? { projectId } : {}) };
    }
  } else if ((env.STORAGE_PROVIDER ?? 'local') === 'local') {
    const directory = env.BACKUP_LOCAL_DIR?.trim() || '.backups';
    if (directory.includes('\0')) problem ??= 'BACKUP_LOCAL_DIR is not valid';
    else target = { kind: 'local', directory: resolve(directory) };
  } else problem ??= 'BACKUP_GCS_BUCKET is not set';
  let key: BackupKey | null = null;
  try {
    key = backupKey(env);
  } catch (error) {
    problem ??= (error as Error).message;
  }
  return { target, key, tools, problem };
}

export function describeTarget(target: BackupTarget | null) {
  if (!target) return 'Not configured';
  return target.kind === 'gcs'
    ? `Google Cloud Storage bucket ${target.bucket}`
    : 'Local folder (development)';
}
