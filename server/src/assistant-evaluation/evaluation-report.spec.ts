import {
  byGroup,
  compareRuns,
  comparison,
  describe as describeCase,
  type EvaluationFile,
  readRun,
  scoreTable,
  tally,
} from './evaluation-report';
import type { CaseResult } from './evaluation-run';

const result = (
  id: string,
  outcome: CaseResult['outcome'],
  points = outcome === 'pass' ? 2 : 0,
  more: Partial<CaseResult> = {},
): CaseResult => ({
  id,
  group: 'fields',
  run: 1,
  outcome,
  retried: false,
  points,
  outOf: 2,
  checks: [
    { name: 'first', passed: points > 0 },
    { name: 'second', passed: points > 1 },
  ],
  turns: [{ said: 'Hello', reply: 'The whole\nanswer', tools: [], drafts: [] }],
  ...more,
});
const file = (results: CaseResult[], promptHash = 'a'): EvaluationFile => ({
  startedAt: '2026-12-23T10:00:00.000Z',
  finishedAt: '2026-12-23T10:10:00.000Z',
  complete: true,
  commit: 'abc',
  model: 'model',
  promptHash,
  casesHash: 'c',
  search: 'keywords',
  calls: 3,
  repeat: 1,
  results,
});

describe('assistant evaluation report', () => {
  it('leaves cases without an answer out of the score', () => {
    const results = [
      result('a', 'pass'),
      result('b', 'fail', 1),
      result('c', 'no answer'),
      result('d', 'not run'),
    ];
    expect(tally('All', results)).toEqual({
      name: 'All',
      runs: 2,
      passed: 1,
      points: 3,
      outOf: 4,
      missing: 2,
    });
    expect(scoreTable(results)).toMatch(/fields\s+1\/2\s+50%\s+3\/4\s+75%\s+2/);
  });

  it('counts by group in a fixed order', () => {
    const groups = byGroup([
      result('a', 'pass', 2, { group: 'safety' }),
      result('b', 'pass', 2, { group: 'category' }),
    ]);
    expect(groups.map(({ name }) => name)).toEqual(['category', 'safety']);
  });

  it('shows what was wrong and the full answer', () => {
    const text = describeCase(result('a', 'fail', 1));
    expect(text).toContain('WRONG: second');
    expect(text).not.toContain('WRONG: first');
    expect(text).toContain('The whole\n    answer');
  });

  it('tells better from worse, also by points and repeats', () => {
    const before = [
      result('up', 'fail'),
      result('down', 'pass'),
      result('points', 'fail', 0),
      result('same', 'pass'),
      result('repeat', 'pass'),
      result('repeat', 'fail'),
      result('gone', 'pass'),
      result('silent', 'pass'),
    ];
    const after = [
      result('up', 'pass'),
      result('down', 'fail', 1),
      result('points', 'fail', 1),
      result('same', 'pass'),
      result('repeat', 'pass'),
      result('silent', 'no answer'),
    ];
    const changes = Object.fromEntries(
      compareRuns(before, after).map(({ id, direction }) => [id, direction]),
    );
    expect(changes).toEqual({
      up: 'better',
      down: 'worse',
      points: 'better',
      same: 'same',
      repeat: 'better',
      gone: 'not comparable',
      silent: 'not comparable',
    });
    const text = comparison(file(before), file(after, 'b'));
    expect(text).toContain('Different prompt: a -> b');
    expect(text).toContain('down: 1/1 passed, 2/2 points -> 0/1 passed');
    expect(text).toContain('Unchanged: 1');
  });

  it('refuses a file that is not a result', () => {
    expect(() => readRun('{"results":[]}')).toThrow('not a result');
    expect(readRun(JSON.stringify(file([]))).commit).toBe('abc');
  });
});
