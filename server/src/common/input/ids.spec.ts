import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { IsOptional, validateSync } from 'class-validator';
import {
  IsId,
  IsIdArray,
  IsIdList,
  ParseIdPipe,
  ParseOptionalIdPipe,
  parseIdList,
} from './ids';

class Sample {
  @IsOptional()
  @IsId()
  regionId?: number;

  @IsOptional()
  @IsIdArray()
  tagIds?: number[];

  @IsOptional()
  @IsIdList()
  specialtyIds?: string;
}

const errors = (value: object) =>
  validateSync(plainToInstance(Sample, value)).flatMap((e) =>
    Object.values(e.constraints ?? {}),
  );

describe('shared id rules', () => {
  const pipe = new ParseIdPipe();
  const param = { type: 'param' as const, data: 'id' };
  const query = { type: 'query' as const, data: 'teamId' };

  it('parses ids between 1 and 2147483647', () => {
    expect(pipe.transform('1', param)).toBe(1);
    expect(pipe.transform('2147483647', param)).toBe(2147483647);
    expect(pipe.transform('0042', query)).toBe(42);
  });

  it('answers a path id that cannot exist with 404 and a query id with 400', () => {
    for (const value of ['0', '2147483648', '99999999999999999999'])
      expect(() => pipe.transform(value, param)).toThrow(NotFoundException);
    for (const value of ['0', '2147483648', '99999999999999999999'])
      expect(() => pipe.transform(value, query)).toThrow(
        new BadRequestException('teamId must be between 1 and 2147483647'),
      );
  });

  it('answers anything that is not a whole number with 400', () => {
    for (const value of ['abc', '-1', '1.5', '1e3', '', ' 1', undefined])
      expect(() => pipe.transform(value, param)).toThrow(BadRequestException);
  });

  it('lets an optional id be left out', () => {
    expect(
      new ParseOptionalIdPipe().transform(undefined, query),
    ).toBeUndefined();
    expect(() =>
      new ParseOptionalIdPipe().transform('3000000000', query),
    ).toThrow(BadRequestException);
  });

  it('checks body fields, body arrays and comma-separated lists', () => {
    expect(
      errors({ regionId: 5, tagIds: [1, 2], specialtyIds: '1,2' }),
    ).toEqual([]);
    expect(errors({ regionId: 3000000000 })).toEqual([
      'regionId must not be greater than 2147483647',
    ]);
    expect(errors({ tagIds: [1, 3000000000] })).toEqual([
      'each value in tagIds must not be greater than 2147483647',
    ]);
    expect(errors({ tagIds: [0] })).toEqual([
      'each value in tagIds must not be less than 1',
    ]);
    expect(errors({ specialtyIds: '1,3000000000' })).toEqual([
      'specialtyIds must be a comma-separated list of ids between 1 and 2147483647',
    ]);
    expect(parseIdList('3,1,3')).toEqual([3, 1]);
    expect(() => parseIdList('1,99999999999')).toThrow(BadRequestException);
  });
});
