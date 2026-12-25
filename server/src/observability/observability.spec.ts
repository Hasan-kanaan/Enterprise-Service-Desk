import { JsonLogger } from './json-logger';
import { redact, redactText } from './redact';
import { runWithContext } from './request-context';
import {
  resetWorkerRuns,
  trackWorkerRun,
  workerRunStates,
} from './worker-runs';

describe('log redaction', () => {
  it('masks emails, tokens, JWTs, secrets and phone numbers in text', () => {
    const text = redactText(
      'user sara@example.com sent Bearer abc.def.ghi with token=s3cret ' +
        'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjF9.c2lnbmF0dXJlLXZhbHVl ' +
        'hash 0123456789abcdef0123456789abcdef phone +4915112345678',
    );
    expect(text).not.toMatch(
      /sara@|abc\.def|s3cret|eyJhbG|0123456789abcdef|4915112345678/,
    );
    expect(text).toContain('[email]');
    expect(text).toContain('Bearer [redacted]');
  });

  it('drops values under sensitive keys, at any depth', () => {
    expect(
      redact({
        route: '/tickets/:id',
        password: 'hunter2',
        nested: { refreshToken: 'x', email: 'a@b.co', count: 3 },
        headers: { authorization: 'Bearer y', cookie: 'z' },
      }),
    ).toEqual({
      route: '/tickets/:id',
      password: '[redacted]',
      nested: { refreshToken: '[redacted]', email: '[redacted]', count: 3 },
      headers: { authorization: '[redacted]', cookie: '[redacted]' },
    });
  });
});

describe('JSON logger', () => {
  const capture = (env: NodeJS.ProcessEnv = {}) => {
    const lines: Record<string, unknown>[] = [];
    const logger = new JsonLogger(env, (line) =>
      lines.push(JSON.parse(line) as Record<string, unknown>),
    );
    return { logger, lines };
  };

  it('writes one JSON object per line with the request and user IDs', () => {
    const { logger, lines } = capture();
    runWithContext(
      {
        requestId: 'req-123',
        actor: { id: 7, displayName: 'Rami', role: 'ADMIN' },
      },
      () => logger.log('Saved settings for rami@example.com', 'Settings'),
    );
    expect(lines).toEqual([
      expect.objectContaining({
        level: 'info',
        context: 'Settings',
        requestId: 'req-123',
        userId: 7,
        msg: 'Saved settings for [email]',
      }),
    ]);
  });

  it('keeps structured fields and redacts errors and stack traces', () => {
    const { logger, lines } = capture();
    const error = new Error('timeout talking to db for sara@example.com');
    logger.error(
      { msg: 'POST /tickets failed', durationMs: 2300, token: 'abc' },
      error.stack,
      'HttpErrors',
    );
    expect(lines[0]).toMatchObject({
      level: 'error',
      msg: 'POST /tickets failed',
      durationMs: 2300,
      token: '[redacted]',
    });
    expect(String(lines[0].stack)).not.toContain('sara@example.com');
  });

  it('skips levels below LOG_LEVEL', () => {
    const { logger, lines } = capture({ LOG_LEVEL: 'warn' });
    logger.log('quiet');
    logger.debug('quieter');
    logger.warn('loud');
    expect(lines.map((line) => line.msg)).toEqual(['loud']);
  });
});

describe('worker run tracking', () => {
  beforeEach(() => resetWorkerRuns());

  it('remembers successes, failures and consecutive failure counts', async () => {
    await trackWorkerRun('autoClose', () => Promise.resolve(1));
    await expect(
      trackWorkerRun('autoClose', () =>
        Promise.reject(new Error('lost connection to x@y.com')),
      ),
    ).rejects.toThrow('lost connection');
    await expect(
      trackWorkerRun('autoClose', () => Promise.reject(new Error('again'))),
    ).rejects.toThrow('again');
    const state = workerRunStates().get('autoClose')!;
    expect(state.lastSuccessAt).toBeInstanceOf(Date);
    expect(state.consecutiveFailures).toBe(2);
    expect(state.lastError).toBe('Error: again');
    expect(state.running).toBe(false);
    await trackWorkerRun('autoClose', () => Promise.resolve(2));
    expect(workerRunStates().get('autoClose')!.consecutiveFailures).toBe(0);
  });

  it('hands out changed states once for saving', async () => {
    await trackWorkerRun('ticketReminders', () => Promise.resolve());
    expect([...workerRunStates(true).keys()]).toEqual(['ticketReminders']);
    expect(workerRunStates(true).size).toBe(0);
  });
});
