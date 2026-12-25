import { execFile, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { Client } from 'pg';

const run = promisify(execFile);

export type PgTool = 'pg_dump' | 'pg_restore';

/** An error's message, also for errors from another realm (Node internals). */
export function errorMessage(error: unknown, fallback = 'unknown error') {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message ? message : fallback;
}

/**
 * Where pg_dump and pg_restore run: on this machine (PG_BIN_DIR or PATH), or
 * inside a Docker container that has them (PG_DOCKER_CONTAINER, for local
 * development: the database container itself).
 */
export type PgTools = { binDir: string | null; container: string | null };

/** Docker's own rule for container names; nothing else reaches the command. */
export const CONTAINER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

/** PostgreSQL's port inside the database container. */
export const CONTAINER_DATABASE_PORT = '5432';

export function pgToolPath(tool: PgTool, binDir: string | null) {
  if (!binDir) return tool;
  return join(binDir, process.platform === 'win32' ? `${tool}.exe` : tool);
}

/**
 * The command for a tool. With a container: `docker exec -i -e PGHOST ...
 * <container> <tool> ...`. Each `-e` carries only a variable's name, so
 * Docker copies the value from its own environment (set below) and the
 * password never appears on a command line or in a process list.
 */
export function toolCommand(
  tool: PgTool,
  tools: PgTools,
  args: string[],
  connection: NodeJS.ProcessEnv = {},
) {
  const env = { ...process.env, ...connection };
  if (!tools.container)
    return { command: pgToolPath(tool, tools.binDir), args, env };
  if (!CONTAINER_NAME.test(tools.container))
    throw new Error('PG_DOCKER_CONTAINER is not a valid container name');
  const names = Object.keys(connection).filter(
    (name) => connection[name] !== undefined,
  );
  return {
    command: 'docker',
    args: [
      'exec',
      '-i',
      ...names.flatMap((name) => ['-e', name]),
      tools.container,
      tool,
      ...args,
    ],
    env,
  };
}

/**
 * libpq settings for a connection URL, passed to pg_dump and pg_restore
 * through their environment so the password never appears in a process list.
 */
export function pgEnvironment(databaseUrl: string): NodeJS.ProcessEnv {
  const url = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol))
    throw new Error('Not a PostgreSQL connection URL');
  const env: NodeJS.ProcessEnv = {
    PGHOST: url.searchParams.get('host') ?? (url.hostname || 'localhost'),
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, '')),
    PGCONNECT_TIMEOUT: '10',
  };
  if (url.username) env.PGUSER = decodeURIComponent(url.username);
  if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
  const sslmode = url.searchParams.get('sslmode');
  if (sslmode) env.PGSSLMODE = sslmode;
  if (!env.PGDATABASE) throw new Error('The connection URL names no database');
  return env;
}

/**
 * libpq settings as seen from where the tool runs. Inside the database
 * container, "localhost" is the database itself on its internal port, while
 * the URL names the port published on this machine: loopback hosts are
 * pointed at the container's own server. Other hosts stay as they are.
 */
export function toolConnection(databaseUrl: string, tools: PgTools) {
  const env = pgEnvironment(databaseUrl);
  if (tools.container && LOOPBACK.has(env.PGHOST!.toLowerCase())) {
    env.PGHOST = '127.0.0.1';
    env.PGPORT = CONTAINER_DATABASE_PORT;
  }
  return env;
}

/** pg's own client, without Prisma-only parameters such as ?schema=. */
export function pgClient(databaseUrl: string) {
  const url = new URL(databaseUrl);
  url.searchParams.delete('schema');
  url.searchParams.delete('connection_limit');
  url.searchParams.delete('pool_timeout');
  return new Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 10_000,
  });
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Host, port and database, so two spellings of one database compare equal. */
export function databaseIdentity(databaseUrl: string) {
  const env = pgEnvironment(databaseUrl);
  const host = env.PGHOST!.toLowerCase();
  return `${LOOPBACK.has(host) ? 'localhost' : host}:${env.PGPORT}/${env.PGDATABASE}`;
}

export function sameDatabase(a: string, b: string) {
  return databaseIdentity(a) === databaseIdentity(b);
}

export function parseToolVersion(text: string) {
  const match = /(\d+)(?:\.(\d+))?/.exec(text.replace(/^[^)]*\)/, ''));
  if (!match) return null;
  return {
    text: `${match[1]}${match[2] ? `.${match[2]}` : ''}`,
    major: Number(match[1]),
  };
}

export async function toolVersion(tool: PgTool, tools: PgTools) {
  try {
    const { command, args, env } = toolCommand(tool, tools, ['--version']);
    const { stdout } = await run(command, args, {
      env,
      timeout: 10_000,
      windowsHide: true,
    });
    return parseToolVersion(stdout);
  } catch {
    return null;
  }
}

/** server_version_num, e.g. 170012 → { text: '17.12', major: 17 }. */
export function parseServerVersion(num: string | number) {
  const value = Number(num);
  if (!Number.isInteger(value) || value < 100000) return null;
  const major = Math.floor(value / 10000);
  return { text: `${major}.${value % 10000}`, major };
}

export type ToolCheck = {
  ok: boolean;
  pgDump: string | null;
  database: string | null;
  message: string;
};

export function compareVersions(
  pgDump: { text: string; major: number } | null,
  database: { text: string; major: number } | null,
): ToolCheck {
  if (!pgDump)
    return {
      ok: false,
      pgDump: null,
      database: database?.text ?? null,
      message:
        'pg_dump was not found. Install the PostgreSQL client tools and set PG_BIN_DIR if they are not on PATH, or set PG_DOCKER_CONTAINER to a running container that has them.',
    };
  if (!database)
    return {
      ok: false,
      pgDump: pgDump.text,
      database: null,
      message: 'The database version could not be read.',
    };
  if (pgDump.major < database.major)
    return {
      ok: false,
      pgDump: pgDump.text,
      database: database.text,
      message: `pg_dump ${pgDump.text} is older than the database (${database.text}). Install pg_dump ${database.major} or later.`,
    };
  return {
    ok: true,
    pgDump: pgDump.text,
    database: database.text,
    message: `pg_dump ${pgDump.text} can back up PostgreSQL ${database.text}.`,
  };
}

/** Keeps the last few KB of a tool's error output, for a failure message. */
function collectStderr(child: ReturnType<typeof spawn>) {
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-4000);
  });
  return () => stderr;
}

function exited(
  child: ReturnType<typeof spawn>,
  tool: string,
  stderr: () => string,
) {
  return new Promise<void>((resolve, reject) => {
    child.once('error', (error) =>
      reject(new Error(`${tool} could not start: ${error.message}`)),
    );
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else {
        const detail = stderr()
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(-3)
          .join(' ');
        reject(
          new Error(
            `${tool} failed (${signal ?? `exit code ${code}`})${detail ? `: ${detail}` : ''}`,
          ),
        );
      }
    });
  });
}

/**
 * Starts pg_dump in custom format; read its stdout, await `done`. Tests pass
 * `override` to run a stand-in command with the same environment.
 */
export function startDump(
  databaseUrl: string,
  tools: PgTools,
  override?: { command: string; args: string[] },
) {
  const connection = toolConnection(databaseUrl, tools);
  const { command, args, env } = override
    ? { ...override, env: { ...process.env, ...connection } }
    : toolCommand(
        'pg_dump',
        tools,
        ['--format=custom', '--no-password'],
        connection,
      );
  const child = spawn(command, args, {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const done = exited(child, 'pg_dump', collectStderr(child));
  // Reported through `done`; stops an unhandled rejection if nobody awaits yet.
  done.catch(() => {});
  return { stdout: child.stdout, done, kill: () => child.kill() };
}

/**
 * Restores a custom-format dump into an empty database. The dump goes in on
 * stdin, so the same call works when pg_restore runs inside a container that
 * can't see this machine's files.
 */
export async function restoreDump(
  dumpPath: string,
  targetUrl: string,
  tools: PgTools,
) {
  const connection = toolConnection(targetUrl, tools);
  const { command, args, env } = toolCommand(
    'pg_restore',
    tools,
    [
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      '--no-password',
      `--dbname=${connection.PGDATABASE}`,
    ],
    connection,
  );
  const child = spawn(command, args, {
    env,
    stdio: ['pipe', 'ignore', 'pipe'],
    windowsHide: true,
  });
  const done = exited(child, 'pg_restore', collectStderr(child));
  done.catch(() => {});
  // A restore that stops early closes stdin; its exit code tells why.
  await pipeline(createReadStream(dumpPath), child.stdin).catch(() => {});
  await done;
}

/** Tables outside PostgreSQL's own schemas; a restore target must have none. */
export async function userTableCount(databaseUrl: string) {
  const client = pgClient(databaseUrl);
  await client.connect();
  try {
    const result = await client.query<{ count: string }>(
      `SELECT count(*) AS count FROM pg_catalog.pg_class c
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
          AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname NOT LIKE 'pg_toast%'`,
    );
    return Number(result.rows[0].count);
  } finally {
    await client.end();
  }
}
