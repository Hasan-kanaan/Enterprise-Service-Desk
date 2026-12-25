import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { Logger } from '@nestjs/common';
import { Client } from 'pg';
import { AI_MODEL } from '../ai/ai-contract';
import { easyModel } from '../ai/ai-models';
import { ASSISTANT_LIMITS } from '../ai/assistant/assistant.contract';
import { GeminiAssistantModel } from '../ai/assistant/assistant-model';
import { PrismaService } from '../prisma/prisma.service';
import { deployedMode } from '../security/security.config';
import {
  CallPacer,
  EvaluationModel,
  openAssistant,
  promptHash,
} from './evaluation-assistant';
import { CASES } from './evaluation-cases';
import type { EvaluationCase } from './evaluation-checks';
import {
  comparison,
  describe,
  type EvaluationFile,
  readRun,
  scoreTable,
} from './evaluation-report';
import { runCases } from './evaluation-run';
import { createWorld, findWorlds, removeWorld } from './evaluation-world';

const RESULTS = resolve('../evals/data/assistant');
const CALLS_PER_MINUTE = 12;
const LIKELY_CALLS_PER_MINUTE = 8;
const LOCK = 'service-desk.assistant-evaluation';
const CASE_SOURCES = [
  './evaluation-cases',
  './evaluation-checks',
  './evaluation-world',
];
const HELP = `Asks the chat assistant ${CASES.length} test questions with your Gemini key and scores the answers.

  --list            show the cases and stop
  --only <ids>      only these cases or groups, separated by commas
  --repeat <n>      ask every case n times (1 to 10)
  --compare <file>  show what got better or worse since that result
  --help            show this text`;

const print = (text = '') => process.stdout.write(`${text}\n`);

function chosenCases(only: string | undefined): EvaluationCase[] {
  if (only === undefined) return CASES;
  const wanted = only
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const unknown = wanted.filter(
    (item) => !CASES.some(({ id, group }) => item === id || item === group),
  );
  if (!wanted.length || unknown.length)
    throw new Error(
      `Unknown case or group: ${unknown.join(', ') || '(none given)'}. See --list.`,
    );
  return CASES.filter(({ id, group }) =>
    wanted.some((item) => item === id || item === group),
  );
}

function earlierRun(file: string | undefined) {
  if (file === undefined) return null;
  const path = [
    resolve(process.env.INIT_CWD ?? '.', file),
    resolve(file),
    join(RESULTS, basename(file)),
  ].find(existsSync);
  if (!path) throw new Error(`No such file: ${file}`);
  return readRun(readFileSync(path, 'utf8'));
}

function git(...args: string[]) {
  try {
    return execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

function commit() {
  const id = git('rev-parse', '--short=10', 'HEAD');
  if (!id) return 'unknown';
  return git('status', '--porcelain') ? `${id}+changes` : id;
}

function casesHash() {
  const hash = createHash('sha256');
  for (const source of CASE_SOURCES)
    hash.update(
      readFileSync(`${join(__dirname, source)}${extname(__filename)}`),
    );
  return hash.digest('hex').slice(0, 12);
}

function save(run: EvaluationFile) {
  mkdirSync(RESULTS, { recursive: true });
  const file = join(
    RESULTS,
    `${run.startedAt.slice(0, 19).replaceAll(':', '-')}.json`,
  );
  writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
  return file;
}

async function onlyOneRun() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  client.on('error', () => undefined);
  await client.connect();
  const { rows } = await client.query<{ free: boolean }>(
    'SELECT pg_try_advisory_lock(hashtext($1)) AS free',
    [LOCK],
  );
  if (rows[0].free) return client;
  await client.end();
  throw new Error('Another evaluation is running on this database');
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((argument) => argument !== '--'),
    options: {
      list: { type: 'boolean' },
      help: { type: 'boolean' },
      only: { type: 'string' },
      repeat: { type: 'string', default: '1' },
      compare: { type: 'string' },
    },
  });
  if (values.help) return print(HELP);
  const cases = chosenCases(values.only);
  if (values.list) {
    for (const { group, id, who, say } of cases)
      print(`${group.padEnd(13)} ${id.padEnd(31)} ${who}: ${say.join(' / ')}`);
    return;
  }
  const repeat = Number(values.repeat);
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 10)
    throw new Error('--repeat must be a whole number from 1 to 10');
  if (deployedMode())
    throw new Error(
      'The evaluation only runs with NODE_ENV=development or test, never in production',
    );
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const gemini = new GeminiAssistantModel();
  if (!gemini.enabled) throw new Error('GEMINI_API_KEY is not set');
  if (process.env.AI_MODEL && process.env.AI_MODEL !== AI_MODEL)
    throw new Error(`AI_MODEL must be ${AI_MODEL} or empty`);
  process.env.AI_FALLBACK_MODEL = 'off';
  const easy = easyModel();
  const earlier = earlierRun(values.compare);

  Logger.overrideLogger(false);
  const stop = new AbortController();
  const onSignal = () => {
    if (stop.signal.aborted) return;
    print('\nStopping. The test data is removed first, please wait.');
    stop.abort();
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.on(signal, onSignal);
  const sleep = async (ms: number) => {
    await delay(ms, undefined, { signal: stop.signal });
  };

  const lock = await onlyOneRun();
  const prisma = new PrismaService();
  try {
    for (const tag of await findWorlds(prisma)) {
      await removeWorld(prisma, tag);
      print('Removed test data that an interrupted run left behind.');
    }
    const estimate =
      cases.reduce((total, { calls }) => total + calls, 0) * repeat;
    print(
      `${cases.length} cases${repeat > 1 ? `, ${repeat} times each` : ''}: about ${estimate} calls to Gemini and ${Math.max(1, Math.ceil(estimate / LIKELY_CALLS_PER_MINUTE))} minutes.`,
    );
    print(
      "The calls count toward your key's daily limit. Don't use the assistant in the app until this is done.\n",
    );
    const startedAt = new Date().toISOString();
    const about = {
      startedAt,
      commit: commit(),
      model: easy ? `${AI_MODEL}, easy questions ${easy}` : AI_MODEL,
      promptHash: promptHash(),
      casesHash: casesHash(),
      search: 'keywords',
      repeat,
    };
    const pacer = new CallPacer(
      CALLS_PER_MINUTE,
      ASSISTANT_LIMITS.modelCalls,
      sleep,
    );
    const world = await createWorld(prisma);
    let file: string;
    let run: EvaluationFile;
    try {
      let done = 0;
      const results = await runCases({
        cases,
        repeat,
        tickets: world.tickets,
        open: openAssistant(
          prisma,
          world,
          new EvaluationModel(gemini, world.prefix, stop.signal),
          pacer,
        ),
        sleep,
        stopping: stop.signal,
        onRetry: (id, problem, wait) =>
          print(
            `         ${id}: ${problem}, trying once more in ${Math.round(wait / 1000)} seconds`,
          ),
        onResult: ({ id, outcome, points, outOf, retried }) => {
          done += 1;
          print(
            `[${String(done).padStart(3)}/${cases.length * repeat}] ${outcome.toUpperCase().padEnd(9)} ${id} (${points}/${outOf}${retried ? ', second try' : ''}), ${pacer.calls} calls so far`,
          );
        },
      });
      run = {
        ...about,
        finishedAt: new Date().toISOString(),
        complete: results.every(
          ({ outcome }) => outcome === 'pass' || outcome === 'fail',
        ),
        calls: pacer.calls,
        results,
      };
      file = save(run);
    } finally {
      await removeWorld(prisma, world.tag);
      print('\nThe test data is removed.');
    }
    const wrong = run.results.filter(
      ({ outcome }) => outcome === 'fail' || outcome === 'no answer',
    );
    if (wrong.length)
      print(`\nNot passed:\n\n${wrong.map(describe).join('\n\n')}`);
    print(`\n${scoreTable(run.results)}`);
    if (earlier) print(`\n${comparison(earlier, run)}`);
    if (run.results.some(({ outcome }) => outcome === 'not run'))
      print(
        stop.signal.aborted
          ? '\nStopped before the end: some cases were not asked.'
          : '\nGemini stopped answering, so the remaining cases were not asked. Try again later.',
      );
    print(`\n${relative(resolve('..'), file)}`);
    process.exitCode = stop.signal.aborted ? 130 : run.complete ? 0 : 2;
  } finally {
    await prisma.$disconnect();
    await lock.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'The evaluation failed'}\n`,
  );
  process.exitCode = 1;
});
