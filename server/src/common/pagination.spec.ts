import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { paged, PageQuery, pageWindow } from './pagination';

describe('numbered pagination', () => {
  it('defaults to page 1 of 20 and turns a page into skip/take', () => {
    expect(pageWindow()).toMatchObject({
      page: 1,
      pageSize: 20,
      skip: 0,
      take: 20,
    });
    expect(pageWindow({ page: 3, pageSize: 25 })).toMatchObject({
      skip: 50,
      take: 25,
    });
  });

  it.each([
    { page: 0 },
    { page: -1 },
    { page: 1.5 },
    { pageSize: 0 },
    { pageSize: 101 },
  ])('rejects %o', (query) => {
    expect(() => pageWindow(query)).toThrow(BadRequestException);
  });

  it('escapes LIKE wildcards in search and ignores a blank one', () => {
    expect(pageWindow({ search: '50%_off' }).search).toBe('50\\%\\_off');
    expect(pageWindow({ search: '   ' }).search).toBeUndefined();
  });

  it('validates the query DTO from strings, as the HTTP pipe does', async () => {
    const valid = plainToInstance(PageQuery, { page: '2', pageSize: '100' });
    expect(await validate(valid)).toEqual([]);
    expect(valid).toMatchObject({ page: 2, pageSize: 100 });
    for (const bad of [
      { page: '0' },
      { page: 'x' },
      { pageSize: '101' },
      { search: 'x'.repeat(121) },
    ])
      expect(
        (await validate(plainToInstance(PageQuery, bad))).length,
      ).toBeGreaterThan(0);
  });

  it('answers { items, total, page, pageSize }', () => {
    expect(paged([1, 2], 42, { page: 3, pageSize: 2 })).toEqual({
      items: [1, 2],
      total: 42,
      page: 3,
      pageSize: 2,
    });
  });
});
