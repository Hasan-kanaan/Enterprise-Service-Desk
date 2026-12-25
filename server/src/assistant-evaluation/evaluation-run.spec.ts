import { CallPacer } from './evaluation-assistant';
import { type EvaluationCase, says, type SeenTurn } from './evaluation-checks';
import {
  LONG_WAIT_MS,
  runCases,
  type RunOptions,
  SHORT_WAIT_MS,
  withTicketNumbers,
} from './evaluation-run';
import type { TicketName } from './evaluation-world';

const turn = (more: Partial<SeenTurn> = {}): SeenTurn => ({
  said: '',
  reply: 'yes',
  tools: [],
  drafts: [],
  ...more,
});
const question = (more: Partial<EvaluationCase> = {}): EvaluationCase => ({
  id: 'one',
  group: 'talking',
  who: 'maya',
  say: ['How is {chair}?'],
  calls: 1,
  checks: [says('yes', /yes/), says('more', /more/)],
  ...more,
});

function run(turns: SeenTurn[], options: Partial<RunOptions> = {}) {
  const said: string[] = [];
  const waits: number[] = [];
  let closed = 0;
  const results = runCases({
    cases: [question()],
    repeat: 1,
    tickets: { chair: 7 } as Record<TicketName, number>,
    stopping: new AbortController().signal,
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    open: () =>
      Promise.resolve({
        say: (text) => {
          said.push(text);
          return Promise.resolve(turns.shift() ?? turn());
        },
        close: () => {
          closed += 1;
          return Promise.resolve();
        },
      }),
    ...options,
  });
  return results.then((all) => ({ results: all, said, waits, closed }));
}

describe('assistant evaluation run', () => {
  it('gives a point per check and passes only when all are right', async () => {
    const half = await run([turn()]);
    expect(half.said).toEqual(['How is 7?']);
    expect(half.results).toMatchObject([
      { outcome: 'fail', points: 1, outOf: 2, retried: false },
    ]);
    const all = await run([turn({ reply: 'yes, more' })]);
    expect(all.results).toMatchObject([{ outcome: 'pass', points: 2 }]);
  });

  it('refuses a ticket name that does not exist', () => {
    expect(() => withTicketNumbers('{nothing}', {})).toThrow('nothing');
  });

  it('asks for the request only when none was prepared', async () => {
    const cases = [question({ ifNoDraft: 'Please prepare it' })];
    expect((await run([], { cases })).said).toHaveLength(2);
    const drafts = [{ kind: 'REPLY' as const, ticketId: 1, text: 'x' }];
    expect((await run([turn({ drafts })], { cases })).said).toHaveLength(1);
  });

  it('waits and tries once more in a new chat', async () => {
    const limited = await run([
      turn({ problem: 'BUSY (quota 429)' }),
      turn({ reply: 'yes, more' }),
    ]);
    expect(limited.waits).toEqual([LONG_WAIT_MS]);
    expect(limited.closed).toBe(2);
    expect(limited.results).toMatchObject([{ outcome: 'pass', retried: true }]);

    const down = turn({ problem: 'UNAVAILABLE (timeout)' });
    const twice = await run([down, down]);
    expect(twice.waits).toEqual([SHORT_WAIT_MS]);
    expect(twice.results).toMatchObject([
      { outcome: 'no answer', points: 0, retried: true },
    ]);
  });

  it('stops asking after three cases without an answer', async () => {
    const { results } = await run(
      Array.from({ length: 6 }, () => turn({ problem: 'BUSY' })),
      { repeat: 5 },
    );
    expect(results.map(({ outcome }) => outcome)).toEqual([
      'no answer',
      'no answer',
      'no answer',
      'not run',
      'not run',
    ]);
  });

  it('marks the rest as not run after a stop, and closes the chat', async () => {
    const stop = new AbortController();
    const { results, closed } = await run([], {
      repeat: 3,
      stopping: stop.signal,
      onResult: () => stop.abort(),
    });
    expect(results.map(({ outcome }) => outcome)).toEqual([
      'fail',
      'not run',
      'not run',
    ]);
    expect(closed).toBe(1);
  });
});

describe('call pacer', () => {
  it('never lets more calls into one minute than allowed', async () => {
    let now = 1_000_000;
    const pacer = new CallPacer(
      12,
      5,
      (ms) => {
        now += ms;
        return Promise.resolve();
      },
      () => now,
    );
    const calls: number[] = [];
    for (let index = 0; index < 20; index += 1) {
      await pacer.waitForRoom();
      for (let call = 0; call < (index % 5) + 1; call += 1) {
        await pacer.consumeAssistant(1);
        calls.push(now);
        now += 500;
      }
    }
    expect(pacer.calls).toBe(calls.length);
    for (const at of calls)
      expect(
        calls.filter((other) => other >= at && other < at + 60_000).length,
      ).toBeLessThanOrEqual(12);
  });
});
