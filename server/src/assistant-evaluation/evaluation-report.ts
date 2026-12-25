import { GROUPS } from './evaluation-checks';
import type { CaseResult } from './evaluation-run';

export type EvaluationFile = {
  startedAt: string;
  finishedAt: string;
  complete: boolean;
  commit: string;
  model: string;
  promptHash: string;
  casesHash: string;
  search: string;
  calls: number;
  repeat: number;
  results: CaseResult[];
};

export type Tally = {
  name: string;
  runs: number;
  passed: number;
  points: number;
  outOf: number;
  missing: number;
};

const answered = ({ outcome }: CaseResult) =>
  outcome === 'pass' || outcome === 'fail';

export function tally(name: string, results: CaseResult[]): Tally {
  const counted = results.filter(answered);
  const sum = (value: (result: CaseResult) => number) =>
    counted.reduce((total, result) => total + value(result), 0);
  return {
    name,
    runs: counted.length,
    passed: counted.filter(({ outcome }) => outcome === 'pass').length,
    points: sum(({ points }) => points),
    outOf: sum(({ outOf }) => outOf),
    missing: results.length - counted.length,
  };
}

export const byGroup = (results: CaseResult[]) =>
  GROUPS.flatMap((group) => {
    const own = results.filter((result) => result.group === group);
    return own.length ? [tally(group, own)] : [];
  });

export const percent = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 100)}%` : '-';

export function table(header: string[], rows: string[][]) {
  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => row[column].length)),
  );
  const line = (cells: string[]) =>
    cells
      .map((cell, column) =>
        column ? cell.padStart(widths[column]) : cell.padEnd(widths[column]),
      )
      .join('  ')
      .trimEnd();
  return [
    line(header),
    line(widths.map((width) => '-'.repeat(width))),
    ...rows.map(line),
  ].join('\n');
}

export function scoreTable(results: CaseResult[]) {
  const row = ({ name, runs, passed, points, outOf, missing }: Tally) => [
    name,
    `${passed}/${runs}`,
    percent(passed, runs),
    `${points}/${outOf}`,
    percent(points, outOf),
    missing ? String(missing) : '',
  ];
  return table(
    ['Group', 'Passed', '', 'Points', '', 'No answer or not run'],
    [...byGroup(results).map(row), row(tally('All', results))],
  );
}

export function describe({
  id,
  run,
  outcome,
  points,
  outOf,
  checks,
  turns,
}: CaseResult) {
  return [
    `${id} (run ${run}): ${outcome}, ${points} of ${outOf} points`,
    ...checks
      .filter(({ passed }) => !passed)
      .map(({ name }) => `  WRONG: ${name}`),
    ...turns.flatMap(({ said, reply, tools, drafts, problem }) => [
      `  Person: ${said}`,
      `  Tools: ${tools.join(', ') || 'none'}`,
      ...drafts.map((draft) => `  Draft: ${JSON.stringify(draft)}`),
      ...(problem ? [`  Problem: ${problem}`] : []),
      `  Assistant: ${reply.replaceAll('\n', '\n    ')}`,
    ]),
  ].join('\n');
}

export type Change = {
  id: string;
  before: Tally;
  after: Tally;
  direction: 'better' | 'worse' | 'same' | 'not comparable';
};

export function compareRuns(before: CaseResult[], after: CaseResult[]) {
  const ids = [...new Set([...before, ...after].map(({ id }) => id))];
  return ids.map((id): Change => {
    const own = (results: CaseResult[]) =>
      tally(
        id,
        results.filter((result) => result.id === id),
      );
    const [old, now] = [own(before), own(after)];
    const share = (part: number, whole: number) => part / whole;
    const difference =
      share(now.passed, now.runs) - share(old.passed, old.runs) ||
      share(now.points, now.outOf) - share(old.points, old.outOf);
    return {
      id,
      before: old,
      after: now,
      direction:
        !old.runs || !now.runs
          ? 'not comparable'
          : difference > 0
            ? 'better'
            : difference < 0
              ? 'worse'
              : 'same',
    };
  });
}

export function comparison(before: EvaluationFile, after: EvaluationFile) {
  const changes = compareRuns(before.results, after.results);
  const shown = ({ passed, runs, points, outOf }: Tally) =>
    runs ? `${passed}/${runs} passed, ${points}/${outOf} points` : '-';
  const list = (direction: Change['direction'], title: string) => {
    const own = changes.filter((change) => change.direction === direction);
    return own.length
      ? [
          `${title}:`,
          ...own.map(
            (change) =>
              `  ${change.id}: ${shown(change.before)} -> ${shown(change.after)}`,
          ),
        ]
      : [];
  };
  const comparable = new Set(
    changes
      .filter(({ direction }) => direction !== 'not comparable')
      .map(({ id }) => id),
  );
  const shared = (results: CaseResult[]) =>
    results.filter(({ id }) => comparable.has(id));
  const old = byGroup(shared(before.results));
  const now = byGroup(shared(after.results));
  const rows = [
    ...old.map((group) => [
      group,
      now.find(({ name }) => name === group.name) ?? group,
    ]),
    [tally('All', shared(before.results)), tally('All', shared(after.results))],
  ].map(([left, right]) => [
    left.name,
    percent(left.passed, left.runs),
    percent(right.passed, right.runs),
    percent(left.points, left.outOf),
    percent(right.points, right.outOf),
  ]);
  const differs = (
    [
      ['model', 'model'],
      ['promptHash', 'prompt'],
      ['casesHash', 'cases, checks or test data'],
    ] as const
  ).flatMap(([key, title]) =>
    before[key] === after[key]
      ? []
      : [`Different ${title}: ${before[key]} -> ${after[key]}`],
  );
  return [
    `Compared with the run of ${before.startedAt} (commit ${before.commit}), only cases answered in both:`,
    ...differs,
    table(['Group', 'Passed', 'now', 'Points', 'now'], rows),
    ...list('better', 'Better'),
    ...list('worse', 'Worse'),
    ...list('not comparable', 'Only in one of the runs, or no answer'),
    `Unchanged: ${changes.filter(({ direction }) => direction === 'same').length}`,
  ].join('\n');
}

export function readRun(text: string): EvaluationFile {
  const file = JSON.parse(text) as Partial<EvaluationFile> | null;
  if (
    !Array.isArray(file?.results) ||
    typeof file.promptHash !== 'string' ||
    typeof file.startedAt !== 'string'
  )
    throw new Error('This file is not a result of assistant:evaluate');
  return file as EvaluationFile;
}
