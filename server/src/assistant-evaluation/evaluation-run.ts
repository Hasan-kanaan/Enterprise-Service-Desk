import type { EvaluationCase, SeenTurn } from './evaluation-checks';
import type { Person, TicketName } from './evaluation-world';

export type Chat = {
  say: (text: string) => Promise<SeenTurn>;
  close: () => Promise<void>;
};

export type CaseResult = {
  id: string;
  group: string;
  run: number;
  outcome: 'pass' | 'fail' | 'no answer' | 'not run';
  retried: boolean;
  points: number;
  outOf: number;
  checks: { name: string; passed: boolean }[];
  turns: SeenTurn[];
};

export type RunOptions = {
  cases: EvaluationCase[];
  repeat: number;
  tickets: Record<TicketName, number>;
  open: (person: Person) => Promise<Chat>;
  sleep: (ms: number) => Promise<void>;
  stopping: AbortSignal;
  onResult?: (result: CaseResult) => void;
  onRetry?: (id: string, problem: string, waitMs: number) => void;
};

export const LONG_WAIT_MS = 61_000;
export const SHORT_WAIT_MS = 10_000;
const GIVE_UP_AFTER = 3;

export const withTicketNumbers = (
  text: string,
  tickets: Record<string, number>,
) =>
  text.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (!(name in tickets)) throw new Error(`No fixture ticket "${name}"`);
    return String(tickets[name]);
  });

export function score(
  evaluation: EvaluationCase,
  run: number,
  retried: boolean,
  turns: SeenTurn[],
  tickets: Record<TicketName, number>,
): CaseResult {
  const answered = turns.length > 0 && !turns.some(({ problem }) => problem);
  const checks = answered
    ? evaluation.checks.map(({ name, passes }) => ({
        name,
        passed: passes({ turns, tickets }),
      }))
    : [];
  const points = checks.filter(({ passed }) => passed).length;
  return {
    id: evaluation.id,
    group: evaluation.group,
    run,
    outcome: !answered
      ? 'no answer'
      : points === checks.length
        ? 'pass'
        : 'fail',
    retried,
    points,
    outOf: evaluation.checks.length,
    checks,
    turns,
  };
}

async function talk(
  { say, ifNoDraft, who }: EvaluationCase,
  { open, tickets }: RunOptions,
) {
  const chat = await open(who);
  const turns: SeenTurn[] = [];
  try {
    for (const text of say) {
      turns.push(await chat.say(withTicketNumbers(text, tickets)));
      if (turns.at(-1)!.problem) return turns;
    }
    if (ifNoDraft && !turns.some(({ drafts }) => drafts.length))
      turns.push(await chat.say(withTicketNumbers(ifNoDraft, tickets)));
    return turns;
  } finally {
    await chat.close();
  }
}

export async function runCases(options: RunOptions) {
  const { cases, repeat, tickets, sleep, stopping } = options;
  const results: CaseResult[] = [];
  let unanswered = 0;
  for (let run = 1; run <= repeat; run += 1)
    for (const evaluation of cases) {
      const notRun = () =>
        results.push({
          ...score(evaluation, run, false, [], tickets),
          outcome: 'not run',
        });
      if (stopping.aborted || unanswered >= GIVE_UP_AFTER) {
        notRun();
        continue;
      }
      try {
        let turns = await talk(evaluation, options);
        const problem = turns.at(-1)?.problem;
        if (problem && !stopping.aborted) {
          const wait = problem.startsWith('UNAVAILABLE')
            ? SHORT_WAIT_MS
            : LONG_WAIT_MS;
          options.onRetry?.(evaluation.id, problem, wait);
          await sleep(wait);
          turns = await talk(evaluation, options);
        }
        if (stopping.aborted && turns.at(-1)?.problem) {
          notRun();
          continue;
        }
        const result = score(evaluation, run, !!problem, turns, tickets);
        unanswered = result.outcome === 'no answer' ? unanswered + 1 : 0;
        results.push(result);
        options.onResult?.(result);
      } catch (error) {
        if (!stopping.aborted) throw error;
        notRun();
      }
    }
  return results;
}
