import { HttpException } from '@nestjs/common';

export function waitText(seconds: number) {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

export function tooManyRequestsBody(
  waitMs: number,
  reason = 'Too many requests.',
) {
  const retryAfter = Math.max(1, Math.ceil(waitMs / 1000));
  return {
    statusCode: 429,
    message: `${reason} Try again in ${waitText(retryAfter)}.`,
    retryAfter,
  };
}

export class TooManyRequestsException extends HttpException {
  constructor(waitMs: number, reason?: string) {
    super(tooManyRequestsBody(waitMs, reason), 429);
  }
}
