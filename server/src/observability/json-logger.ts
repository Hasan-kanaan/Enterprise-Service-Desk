import { ConsoleLogger, type LoggerService } from '@nestjs/common';
import { redact, redactText } from './redact';
import { requestContext } from './request-context';

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
type Level = (typeof LEVELS)[number];

function minimumLevel(env: NodeJS.ProcessEnv): Level {
  const value = env.LOG_LEVEL?.trim().toLowerCase();
  return (LEVELS as readonly string[]).includes(value ?? '')
    ? (value as Level)
    : 'info';
}

/**
 * Writes one JSON object per line, tagged with the request ID (and the signed
 * in user's ID) so every line one request produced can be found together.
 * Personal data and secrets are removed before anything is written.
 */
export class JsonLogger implements LoggerService {
  private readonly minimum: number;

  constructor(
    env: NodeJS.ProcessEnv = process.env,
    private readonly write: (line: string) => void = (line) =>
      process.stdout.write(`${line}\n`),
  ) {
    this.minimum = LEVELS.indexOf(minimumLevel(env));
  }

  log(message: unknown, ...params: unknown[]) {
    this.emit('info', message, params);
  }
  error(message: unknown, ...params: unknown[]) {
    this.emit('error', message, params);
  }
  warn(message: unknown, ...params: unknown[]) {
    this.emit('warn', message, params);
  }
  debug(message: unknown, ...params: unknown[]) {
    this.emit('debug', message, params);
  }
  verbose(message: unknown, ...params: unknown[]) {
    this.emit('trace', message, params);
  }
  fatal(message: unknown, ...params: unknown[]) {
    this.emit('fatal', message, params);
  }

  private emit(level: Level, message: unknown, params: unknown[]) {
    if (LEVELS.indexOf(level) < this.minimum) return;
    const rest = [...params];
    // Nest appends the logger's context (its class name) as the last string.
    const context =
      rest.length && typeof rest.at(-1) === 'string'
        ? (rest.pop() as string)
        : undefined;
    const request = requestContext();
    const entry: Record<string, unknown> = {
      time: new Date().toISOString(),
      level,
      ...(context ? { context } : {}),
      ...(request ? { requestId: request.requestId } : {}),
      ...(request?.actor ? { userId: request.actor.id } : {}),
    };
    if (typeof message === 'string') entry.msg = redactText(message);
    else if (message instanceof Error) {
      entry.msg = redactText(message.message);
      entry.error = redact(message);
    } else if (message && typeof message === 'object') {
      const fields = redact(message) as Record<string, unknown>;
      Object.assign(entry, fields, {
        time: entry.time,
        level,
        msg: fields.msg ?? fields.message ?? '',
      });
      delete entry.message;
    } else entry.msg = String(message);
    for (const param of rest) {
      if (param === undefined) continue;
      if (param instanceof Error) {
        entry.error = redact(param);
        if (param.stack && LEVELS.indexOf(level) >= LEVELS.indexOf('error'))
          entry.stack = redactText(param.stack);
      } else if (typeof param === 'string') {
        // Nest passes a stack trace as a string after the message.
        entry.stack = redactText(param);
      } else entry.data = redact(param);
    }
    let line: string;
    try {
      line = JSON.stringify(entry);
    } catch {
      line = JSON.stringify({
        time: entry.time,
        level,
        msg: 'Unloggable entry',
      });
    }
    this.write(line);
  }
}

/** JSON lines by default; LOG_FORMAT=pretty keeps Nest's coloured output. */
export function createLogger(env: NodeJS.ProcessEnv = process.env) {
  return env.LOG_FORMAT?.trim().toLowerCase() === 'pretty'
    ? new ConsoleLogger()
    : new JsonLogger(env);
}
