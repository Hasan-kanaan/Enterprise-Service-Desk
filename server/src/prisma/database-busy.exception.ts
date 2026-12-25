import { HttpException } from '@nestjs/common';

export const TICKET_BUSY_MESSAGE =
  'Several people are writing on this ticket right now. Try again in a moment.';

export class DatabaseBusyException extends HttpException {
  constructor(
    message: string,
    readonly retryAfter: number,
  ) {
    super({ statusCode: 503, message, retryAfter }, 503);
  }
}

export const SERVER_BUSY_MESSAGE =
  'The service desk is very busy right now. Nothing was saved. Try again in a few seconds.';
export const SERVER_BUSY_RETRY_SECONDS = 5;

export function isDatabaseOverloaded(error: unknown) {
  const { code, message } = (error ?? {}) as {
    code?: string;
    message?: string;
  };
  return (
    code === 'P2024' ||
    (code === 'P2028' && /Unable to start a transaction/.test(message ?? ''))
  );
}
