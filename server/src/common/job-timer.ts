export const STARTUP_RUN_DELAY_MS = 10 * 1000;

export function startJob(
  run: () => unknown,
  everyMs: number,
  runAtStartup = process.env.JOB_STARTUP_RUNS !== 'off',
) {
  const interval = setInterval(() => void run(), everyMs);
  interval.unref();
  const first =
    runAtStartup && everyMs > STARTUP_RUN_DELAY_MS
      ? setTimeout(() => void run(), STARTUP_RUN_DELAY_MS)
      : undefined;
  first?.unref();
  return () => {
    clearInterval(interval);
    clearTimeout(first);
  };
}
