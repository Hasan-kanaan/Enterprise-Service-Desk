const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const serverDir = resolve(__dirname, '..');
const knownPath = resolve(serverDir, 'prisma/known-drift.sql');

function normalize(text) {
  return text.replace(/\r\n/g, '\n');
}

function compareDrift(actual, known) {
  return normalize(actual) === normalize(known);
}

function main() {
  const result = spawnSync(
    process.execPath,
    [
      resolve(serverDir, 'node_modules/prisma/build/index.js'),
      'migrate',
      'diff',
      '--from-config-datasource',
      '--to-schema',
      'prisma/schema.prisma',
      '--script',
      '--config',
      'prisma7.config.ts',
    ],
    {
      cwd: serverDir,
      encoding: 'utf8',
      env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
    },
  );
  if (result.status !== 0) {
    process.stderr.write(result.stderr ?? '');
    console.error('prisma migrate diff failed.');
    process.exit(2);
  }
  const known = readFileSync(knownPath, 'utf8');
  if (compareDrift(result.stdout, known)) {
    console.log(
      'Schema drift matches prisma/known-drift.sql (Ticket.currentDueAt is a generated column).',
    );
    return;
  }
  console.error(
    'Schema drift differs from prisma/known-drift.sql. The database and schema.prisma disagree in a new way.',
  );
  console.error('--- expected (prisma/known-drift.sql)');
  console.error(normalize(known));
  console.error('--- actual (prisma migrate diff --script)');
  console.error(normalize(result.stdout));
  process.exit(1);
}

if (require.main === module) main();

module.exports = { compareDrift };
