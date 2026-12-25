// Empties the e2e test database and applies every migration again.
//   pnpm --dir server test:db:reset
// Reads TEST_DATABASE_URL from the environment or server/.env. Refuses any
// database whose name does not end in _test (the rule the e2e setup uses)
// and any URL that is also the development DATABASE_URL.
const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parseEnv } = require('node:util');
const { spawnSync } = require('node:child_process');

const serverDir = resolve(__dirname, '..');

/** Returns the URL to reset, or throws with the reason it is refused. */
function testDatabaseUrl(env, fileEnv) {
  const raw = env.TEST_DATABASE_URL ?? fileEnv.TEST_DATABASE_URL;
  if (!raw) throw new Error('Set TEST_DATABASE_URL (environment or server/.env).');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('TEST_DATABASE_URL is not a valid URL.');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol))
    throw new Error('TEST_DATABASE_URL must be a PostgreSQL URL.');
  const name = decodeURIComponent(url.pathname.slice(1));
  if (!name.endsWith('_test'))
    throw new Error(`Refusing to reset "${name}": the name must end in _test.`);
  const development = env.DATABASE_URL ?? fileEnv.DATABASE_URL;
  if (development && development === raw)
    throw new Error('Refusing: TEST_DATABASE_URL is also DATABASE_URL.');
  return { raw, name, host: url.host };
}

function main() {
  const envPath = resolve(serverDir, '.env');
  const fileEnv = existsSync(envPath)
    ? parseEnv(readFileSync(envPath, 'utf8'))
    : {};
  const target = testDatabaseUrl(process.env, fileEnv);
  console.log(`Resetting ${target.name} on ${target.host}...`);
  // prisma7.config.ts loads server/.env, but never overrides a variable that
  // is already set, so this DATABASE_URL wins.
  const result = spawnSync(
    process.execPath,
    [
      resolve(serverDir, 'node_modules/prisma/build/index.js'),
      'migrate',
      'reset',
      '--force',
      '--config',
      'prisma7.config.ts',
    ],
    {
      cwd: serverDir,
      stdio: 'inherit',
      env: { ...process.env, DATABASE_URL: target.raw },
    },
  );
  if (result.status !== 0) process.exit(result.status ?? 1);
  console.log(`${target.name} is empty and fully migrated.`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

module.exports = { testDatabaseUrl };
