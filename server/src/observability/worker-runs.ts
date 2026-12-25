import { redactText } from './redact';

/** Background workers the system health page watches. */
export const WORKER_NAMES = [
  'notificationEmails',
  'autoClose',
  'ticketReminders',
  'helpEmbeddings',
  'knowledgeEmbeddings',
  'documentProcessing',
  'retention',
  'dataExports',
  'assistantSummaries',
] as const;
export type WorkerName = (typeof WORKER_NAMES)[number];

export type WorkerRunState = {
  lastStartedAt: Date | null;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
  lastError: string | null;
  consecutiveFailures: number;
  lastDurationMs: number | null;
  running: boolean;
  dirty: boolean;
};

const states = new Map<WorkerName, WorkerRunState>();

function state(name: WorkerName) {
  let current = states.get(name);
  if (!current) {
    current = {
      lastStartedAt: null,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastError: null,
      consecutiveFailures: 0,
      lastDurationMs: null,
      running: false,
      dirty: false,
    };
    states.set(name, current);
  }
  return current;
}

/**
 * Runs one pass of a worker and remembers how it went, so a worker that
 * keeps failing or silently stops shows up on the system health page. The
 * result and any error pass through unchanged.
 */
export async function trackWorkerRun<T>(
  name: WorkerName,
  run: () => Promise<T>,
): Promise<T> {
  const current = state(name);
  const started = Date.now();
  current.lastStartedAt = new Date(started);
  current.running = true;
  current.dirty = true;
  try {
    const result = await run();
    current.lastSuccessAt = new Date();
    current.consecutiveFailures = 0;
    return result;
  } catch (error) {
    current.lastFailureAt = new Date();
    current.consecutiveFailures++;
    current.lastError = redactText(
      error instanceof Error
        ? `${error.constructor.name}: ${error.message}`
        : 'Unknown error',
    ).slice(0, 300);
    throw error;
  } finally {
    current.lastDurationMs = Date.now() - started;
    current.running = false;
    current.dirty = true;
  }
}

/** This process's runs; `takeDirty` marks them saved. */
export function workerRunStates(takeDirty = false) {
  const result = new Map<WorkerName, WorkerRunState>();
  for (const [name, value] of states) {
    if (takeDirty && !value.dirty) continue;
    result.set(name, { ...value });
    if (takeDirty) value.dirty = false;
  }
  return result;
}

export function markWorkerRunsDirty(names: Iterable<WorkerName>) {
  for (const name of names) {
    const value = states.get(name);
    if (value) value.dirty = true;
  }
}

/** For tests. */
export function resetWorkerRuns() {
  states.clear();
}
