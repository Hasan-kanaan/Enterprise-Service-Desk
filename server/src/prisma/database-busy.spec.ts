import { isDatabaseOverloaded } from './database-busy.exception';
import { SafeHttpErrors } from '../security/http-security';
import type { ArgumentsHost } from '@nestjs/common';

const failure = (code: string, message: string) =>
  Object.assign(new Error(message), { code });

describe('an overloaded database', () => {
  const start = failure(
    'P2028',
    'Transaction API error: Unable to start a transaction in the given time.',
  );

  it('is recognized only when no work had started', () => {
    expect(isDatabaseOverloaded(start)).toBe(true);
    expect(isDatabaseOverloaded(failure('P2024', 'Timed out'))).toBe(true);
    expect(
      isDatabaseOverloaded(failure('P2028', 'Transaction already closed')),
    ).toBe(false);
    expect(isDatabaseOverloaded(null)).toBe(false);
  });

  it('answers 503 with a time to wait', () => {
    const response = {
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const request = {
      method: 'GET',
      originalUrl: '/tickets',
      path: '/tickets',
    };
    new SafeHttpErrors().catch(start, {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    } as unknown as ArgumentsHost);
    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', '5');
    expect(response.status).toHaveBeenCalledWith(503);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 503,
      message:
        'The service desk is very busy right now. Nothing was saved. Try again in a few seconds.',
      retryAfter: 5,
    });
  });
});
