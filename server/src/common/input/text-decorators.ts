import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsString,
  MaxLength,
  ValidateBy,
  type ValidationOptions,
} from 'class-validator';
import { cleanName, nameProblem, normalizeEmail } from './text-rules';

export function IsNameText(options?: ValidationOptions) {
  return applyDecorators(
    IsString(options),
    ValidateBy(
      {
        name: 'isNameText',
        validator: {
          validate: (value: unknown) =>
            typeof value === 'string' && nameProblem(value) === null,
          defaultMessage: (args) =>
            nameProblem(
              typeof args?.value === 'string' ? args.value : '',
              args?.property,
            ) ?? `${args?.property ?? 'Name'} is not a valid name`,
        },
      },
      options,
    ),
  );
}

export function NameText(maxLength: number, options?: ValidationOptions) {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? cleanName(value) : value,
    ),
    IsNameText(options),
    MaxLength(maxLength, options),
  );
}

export function NormalizedEmail(options: { emptyAsNull?: boolean } = {}) {
  return Transform(({ value }: { value: unknown }) => {
    const email = normalizeEmail(value);
    return options.emptyAsNull && email === '' ? null : email;
  });
}
