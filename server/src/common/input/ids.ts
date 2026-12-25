import {
  applyDecorators,
  ArgumentMetadata,
  BadRequestException,
  Injectable,
  NotFoundException,
  PipeTransform,
} from '@nestjs/common';
import {
  IsArray,
  IsInt,
  Max,
  Min,
  ValidateBy,
  type ValidationOptions,
} from 'class-validator';
import { MAX_ID } from './text-rules';

export function isId(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_ID
  );
}

export function parseIdList(value: string | undefined, label = 'ids') {
  if (!value) return [];
  const parts = value.split(',');
  if (parts.some((part) => !/^\d{1,10}$/.test(part) || !isId(Number(part))))
    throw new BadRequestException(
      `${label} must be a comma-separated list of ids between 1 and ${MAX_ID}`,
    );
  return [...new Set(parts.map(Number))];
}

@Injectable()
export class ParseIdPipe implements PipeTransform<unknown, number> {
  transform(value: unknown, metadata: ArgumentMetadata): number {
    const label = metadata.data ?? 'id';
    const text = typeof value === 'number' ? String(value) : value;
    if (typeof text !== 'string' || !/^\d+$/.test(text))
      throw new BadRequestException(`${label} must be a whole number`);
    const id = text.length > 10 ? Number.NaN : Number(text);
    if (isId(id)) return id;
    if (metadata.type === 'param') throw new NotFoundException('Not found');
    throw new BadRequestException(`${label} must be between 1 and ${MAX_ID}`);
  }
}

@Injectable()
export class ParseOptionalIdPipe implements PipeTransform<
  unknown,
  number | undefined
> {
  private readonly required = new ParseIdPipe();

  transform(value: unknown, metadata: ArgumentMetadata) {
    return value === undefined || value === ''
      ? undefined
      : this.required.transform(value, metadata);
  }
}

export function IsId(options?: ValidationOptions) {
  return applyDecorators(IsInt(options), Min(1, options), Max(MAX_ID, options));
}

export function IsIdArray(options?: ValidationOptions) {
  const each = { ...options, each: true };
  return applyDecorators(
    IsArray(options),
    IsInt(each),
    Min(1, each),
    Max(MAX_ID, each),
  );
}

export function IsIdList(options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isIdList',
      validator: {
        validate: (value: unknown) => {
          if (typeof value !== 'string') return false;
          if (value === '') return true;
          return value
            .split(',')
            .every((part) => /^\d{1,10}$/.test(part) && isId(Number(part)));
        },
        defaultMessage: (args) =>
          `${args?.property ?? 'ids'} must be a comma-separated list of ids between 1 and ${MAX_ID}`,
      },
    },
    options,
  );
}
