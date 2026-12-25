import { applyDecorators } from '@nestjs/common';
import { ValidateBy, ValidateIf } from 'class-validator';

export function WholeNumber(
  label: string,
  min: number,
  max: number,
  options: { zeroTurnsOff?: boolean } = {},
) {
  const zero = options.zeroTurnsOff ? '0 (off) or ' : '';
  return applyDecorators(
    ValidateIf((_object, value) => value !== undefined),
    ValidateBy({
      name: 'wholeNumber',
      constraints: [min, max],
      validator: {
        validate: (value: unknown) =>
          Number.isInteger(value) &&
          ((zero !== '' && value === 0) ||
            ((value as number) >= min && (value as number) <= max)),
        defaultMessage: () =>
          `${label} must be ${zero}a whole number from ${min} to ${max}.`,
      },
    }),
  );
}
