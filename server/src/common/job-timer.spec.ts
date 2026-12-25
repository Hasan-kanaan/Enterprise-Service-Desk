import { STARTUP_RUN_DELAY_MS, startJob } from './job-timer';

describe('startJob', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('runs once shortly after startup, then on the interval', () => {
    const run = jest.fn();
    const stop = startJob(run, 600_000, true);
    expect(run).not.toHaveBeenCalled();
    jest.advanceTimersByTime(STARTUP_RUN_DELAY_MS);
    expect(run).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(600_000 - STARTUP_RUN_DELAY_MS);
    expect(run).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(600_000);
    expect(run).toHaveBeenCalledTimes(3);
    stop();
    jest.advanceTimersByTime(6_000_000);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('stops before the startup run when the server shuts down early', () => {
    const run = jest.fn();
    startJob(run, 600_000, true)();
    jest.advanceTimersByTime(6_000_000);
    expect(run).not.toHaveBeenCalled();
  });

  it('leaves the first run of a fast job to its interval', () => {
    const run = jest.fn();
    startJob(run, 1_000, true);
    jest.advanceTimersByTime(STARTUP_RUN_DELAY_MS);
    expect(run).toHaveBeenCalledTimes(STARTUP_RUN_DELAY_MS / 1_000);
  });

  it('has no startup run when JOB_STARTUP_RUNS is off', () => {
    const before = process.env.JOB_STARTUP_RUNS;
    process.env.JOB_STARTUP_RUNS = 'off';
    try {
      const run = jest.fn();
      startJob(run, 600_000);
      jest.advanceTimersByTime(599_999);
      expect(run).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      if (before === undefined) delete process.env.JOB_STARTUP_RUNS;
      else process.env.JOB_STARTUP_RUNS = before;
    }
  });
});
