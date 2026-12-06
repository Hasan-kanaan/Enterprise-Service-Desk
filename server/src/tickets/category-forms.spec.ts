import { BadRequestException } from '@nestjs/common';
import {
  FormField,
  normalizeFields,
  sameAnswers,
  validateAnswers,
} from './category-forms';

describe('category forms', () => {
  const fields: FormField[] = normalizeFields([
    {
      label: 'Laptop model',
      type: 'DROPDOWN',
      required: true,
      options: ['13"', '15"'],
    },
    { label: 'Start date', type: 'DATE', required: true },
    { label: 'Monitors', type: 'NUMBER', required: false },
    {
      label: 'Notes',
      type: 'TEXT',
      required: false,
      helpText: '  Anything else  ',
    },
    { label: 'Manager approved', type: 'CHECKBOX', required: true },
  ]);

  it('assigns keys by position and trims text', () => {
    expect(fields.map((f) => f.key)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5']);
    expect(fields[3].helpText).toBe('Anything else');
  });

  it.each([
    [[{ label: '', type: 'TEXT', required: false }], 'label'],
    [[{ label: 'A', type: 'COLOR', required: false }], 'type'],
    [[{ label: 'A', type: 'TEXT' }], 'required'],
    [
      [{ label: 'A', type: 'DROPDOWN', required: false, options: [] }],
      'choices',
    ],
    [
      [{ label: 'A', type: 'DROPDOWN', required: false, options: ['x', 'X'] }],
      'repeats',
    ],
    [
      [
        { label: 'Same', type: 'TEXT', required: false },
        { label: 'same', type: 'TEXT', required: false },
      ],
      'labelled',
    ],
    [
      [{ label: 'A', type: 'TEXT', required: false, options: ['x'] }],
      'dropdown',
    ],
  ])('rejects invalid definitions (%#)', (input, message) => {
    expect(() => normalizeFields(input)).toThrow(message);
  });

  it('caps the number of questions', () => {
    const many = Array.from({ length: 31 }, (_, i) => ({
      label: `Q${i}`,
      type: 'TEXT',
      required: false,
    }));
    expect(() => normalizeFields(many)).toThrow(BadRequestException);
  });

  const valid = { f1: '15"', f2: '2027-01-04', f5: true };

  it('accepts valid answers and drops empty optional ones', () => {
    expect(validateAnswers(fields, { ...valid, f3: 2, f4: '  ' })).toEqual({
      ...valid,
      f3: 2,
    });
  });

  it.each([
    [{ ...valid, f1: undefined }, 'Answer'],
    [{ ...valid, f5: false }, 'Answer'],
    [{ ...valid, f1: '17"' }, 'not valid'],
    [{ ...valid, f2: '2027-02-30' }, 'not valid'],
    [{ ...valid, f2: 'tomorrow' }, 'not valid'],
    [{ ...valid, f3: '2' }, 'not valid'],
    [{ ...valid, f3: Infinity }, 'not valid'],
    [{ ...valid, f4: 'x'.repeat(1001) }, '1000'],
    [{ ...valid, f9: 'extra' }, 'unknown'],
  ])('rejects invalid answers (%#)', (answers, message) => {
    expect(() => validateAnswers(fields, answers)).toThrow(message);
  });

  it('rejects a non-object answer set', () => {
    expect(() => validateAnswers(fields, ['x'])).toThrow(BadRequestException);
  });

  it('compares answers regardless of key order', () => {
    expect(sameAnswers({ f2: 'b', f1: 'a' }, { f1: 'a', f2: 'b' })).toBe(true);
    expect(sameAnswers({ f1: 'a' }, { f1: 'a', f2: 'b' })).toBe(false);
  });
});
