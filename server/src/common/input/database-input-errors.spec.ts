import type { ArgumentsHost } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { SafeHttpErrors } from '../../security/http-security';
import { isDatabaseInputError } from './database-input-errors';

const known = (code: string, originalCode?: string) =>
  new Prisma.PrismaClientKnownRequestError('Database error', {
    code,
    clientVersion: 'test',
    meta: originalCode
      ? { driverAdapterError: { cause: { originalCode } } }
      : undefined,
  });

function respond(error: unknown) {
  const sent: { status?: number; body?: unknown } = {};
  const response = {
    setHeader: jest.fn(),
    status: (code: number) => {
      sent.status = code;
      return response;
    },
    json: (body: unknown) => {
      sent.body = body;
      return response;
    },
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => ({
        method: 'GET',
        originalUrl: '/x',
        path: '/x',
        route: undefined,
      }),
    }),
  } as unknown as ArgumentsHost;
  new SafeHttpErrors().catch(error, host);
  return sent;
}

describe('database input error safety net', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['P2039', '22021'],
    ['P2010', '22003'],
    ['P2010', '22P02'],
    ['P2000', undefined],
    ['P2020', undefined],
    ['P2033', undefined],
    ['P2010', '54000'],
  ])('maps %s (%s) to 400', (code, originalCode) => {
    const error = known(code, originalCode);
    expect(isDatabaseInputError(error)).toBe(true);
    expect(respond(error)).toEqual({
      status: 400,
      body: { statusCode: 400, message: 'Invalid input', error: 'Bad Request' },
    });
  });

  it.each([
    ['unique violation', known('P2002')],
    ['missing table', known('P2010', '42P01')],
    ['plain error', new Error('real failure')],
    [
      'unknown request error',
      new Prisma.PrismaClientUnknownRequestError('x', {
        clientVersion: 'test',
      }),
    ],
  ])('keeps a real server error (%s) as 500', (_label, error) => {
    expect(isDatabaseInputError(error)).toBe(false);
    expect(respond(error)).toEqual({
      status: 500,
      body: { statusCode: 500, message: 'Internal server error' },
    });
  });
});
