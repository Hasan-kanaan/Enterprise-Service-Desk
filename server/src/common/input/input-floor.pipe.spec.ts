import { BadRequestException } from '@nestjs/common';
import { InputFloorPipe } from './input-floor.pipe';

describe('input floor for every string', () => {
  const pipe = new InputFloorPipe();
  const body = { type: 'body' as const };

  it('refuses NUL and direction overrides anywhere in a body, query or param', () => {
    expect(() =>
      pipe.transform({ answers: { f1: ['ok', 'a\u0000b'] } }, body),
    ).toThrow(
      new BadRequestException("answers.f1[1] can't contain control characters"),
    );
    expect(() =>
      pipe.transform('x\u202Ey', { type: 'query', data: 'search' }),
    ).toThrow(
      new BadRequestException(
        "search can't contain text direction override characters",
      ),
    );
    expect(() =>
      pipe.transform('1\u0000', { type: 'param', data: 'id' }),
    ).toThrow(BadRequestException);
    expect(() => pipe.transform({ 'a\u0000': 1 }, body)).toThrow(
      BadRequestException,
    );
  });

  it('turns CRLF into LF and keeps everything else, including null-prototype multipart bodies', () => {
    const multipart = Object.assign(Object.create(null) as object, {
      payload: 'a\r\nb 👋',
    });
    const result = pipe.transform(multipart, body) as Record<string, unknown>;
    expect(Object.getPrototypeOf(result)).toBeNull();
    expect(result.payload).toBe('a\nb 👋');
    expect(pipe.transform({ n: 1, ok: true, none: null }, body)).toEqual({
      n: 1,
      ok: true,
      none: null,
    });
  });

  it('checks passwords, tokens and codes only for NUL', () => {
    expect(
      pipe.transform({ password: 'p\u202Eass\r\nword', code: '12\t34' }, body),
    ).toEqual({ password: 'p\u202Eass\r\nword', code: '12\t34' });
    expect(() => pipe.transform({ newPassword: 'a\u0000' }, body)).toThrow(
      BadRequestException,
    );
  });

  it('leaves custom parameters alone', () => {
    const value = { raw: 'a\u0000' };
    expect(pipe.transform(value, { type: 'custom' })).toBe(value);
  });
});
