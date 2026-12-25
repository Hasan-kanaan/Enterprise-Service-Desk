import { cleanName, nameKey, nameProblem } from '../common/input/text-rules';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';

type Database = Prisma.TransactionClient;

export const FIELD_TYPES = [
  'TEXT',
  'NUMBER',
  'DROPDOWN',
  'DATE',
  'CHECKBOX',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export type FormField = {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  helpText?: string;
  options?: string[];
};
export type FormAnswers = Record<string, string | number | boolean>;

export const FORM_LIMITS = {
  fields: 30,
  label: 120,
  helpText: 200,
  options: 50,
  option: 100,
  text: 1000,
  hint: 500,
} as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Checks an admin's field list and returns it normalized. Keys are assigned by
 * position (f1, f2, …): answers point at their own form version, so keys only
 * need to be unique within one version.
 */
export function normalizeFields(input: unknown): FormField[] {
  if (!Array.isArray(input))
    throw new BadRequestException('Form fields must be a list');
  if (input.length > FORM_LIMITS.fields)
    throw new BadRequestException(
      `A form can have at most ${FORM_LIMITS.fields} questions`,
    );
  const labels = new Set<string>();
  return input.map((raw, index) => {
    const position = `Question ${index + 1}`;
    if (!isRecord(raw))
      throw new BadRequestException(`${position} is not valid`);
    const label = typeof raw.label === 'string' ? cleanName(raw.label) : '';
    if (!label || label.length > FORM_LIMITS.label)
      throw new BadRequestException(
        `${position} needs a label of at most ${FORM_LIMITS.label} characters`,
      );
    const labelProblem = nameProblem(label, `${position} label`);
    if (labelProblem) throw new BadRequestException(labelProblem);
    if (labels.has(nameKey(label)))
      throw new BadRequestException(`Two questions are labelled "${label}"`);
    labels.add(nameKey(label));
    if (!FIELD_TYPES.includes(raw.type as FieldType))
      throw new BadRequestException(`${position} has an unknown type`);
    const type = raw.type as FieldType;
    if (typeof raw.required !== 'boolean')
      throw new BadRequestException(`${position} must say if it is required`);
    const field: FormField = {
      key: `f${index + 1}`,
      label,
      type,
      required: raw.required,
    };
    if (raw.helpText !== undefined && raw.helpText !== null) {
      if (typeof raw.helpText !== 'string')
        throw new BadRequestException(`${position} help text is not valid`);
      const helpText = raw.helpText.trim();
      if (helpText.length > FORM_LIMITS.helpText)
        throw new BadRequestException(
          `${position} help text is longer than ${FORM_LIMITS.helpText} characters`,
        );
      if (helpText) field.helpText = helpText;
    }
    if (type === 'DROPDOWN') {
      const options = Array.isArray(raw.options)
        ? raw.options.map((option) =>
            typeof option === 'string' ? cleanName(option) : '',
          )
        : [];
      if (
        options.length < 1 ||
        options.length > FORM_LIMITS.options ||
        options.some((o) => !o || o.length > FORM_LIMITS.option)
      )
        throw new BadRequestException(
          `${position} needs 1 to ${FORM_LIMITS.options} choices of at most ${FORM_LIMITS.option} characters`,
        );
      const optionProblem = options
        .map((o) => (o ? nameProblem(o, `${position} choices`) : null))
        .find(Boolean);
      if (optionProblem) throw new BadRequestException(optionProblem);
      if (new Set(options.map((o) => nameKey(o))).size !== options.length)
        throw new BadRequestException(`${position} repeats a choice`);
      field.options = options;
    } else if (raw.options !== undefined && raw.options !== null) {
      if (!Array.isArray(raw.options) || raw.options.length)
        throw new BadRequestException(
          `Only dropdown questions have choices (${position})`,
        );
    }
    return field;
  });
}

/** Reads a stored version's fields; they were normalized when saved. */
export function storedFields(value: Prisma.JsonValue): FormField[] {
  return Array.isArray(value) ? (value as unknown as FormField[]) : [];
}

function validDate(value: string) {
  if (!DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/**
 * Validates answers against a form's fields. Never trusts the client: unknown
 * keys, wrong types and missing required answers are all rejected. Empty
 * optional answers are dropped.
 */
export function validateAnswers(
  fields: FormField[],
  input: unknown,
  options: { allowMissing?: boolean } = {},
): FormAnswers {
  const answers = input ?? {};
  if (!isRecord(answers))
    throw new BadRequestException('Form answers must be an object');
  for (const key of Object.keys(answers))
    if (!fields.some((field) => field.key === key))
      throw new BadRequestException('Form answers include an unknown question');
  const result: FormAnswers = {};
  for (const field of fields) {
    let value = answers[field.key];
    if (typeof value === 'string' && field.type !== 'CHECKBOX')
      value = value.trim();
    const empty =
      value === undefined ||
      value === null ||
      value === '' ||
      (field.type === 'CHECKBOX' && value === false);
    if (empty) {
      if (field.required && !options.allowMissing)
        throw new BadRequestException(`Answer "${field.label}"`);
      if (field.type === 'CHECKBOX' && value === false)
        result[field.key] = false;
      continue;
    }
    const invalid = () =>
      new BadRequestException(`The answer to "${field.label}" is not valid`);
    switch (field.type) {
      case 'TEXT':
        if (typeof value !== 'string') throw invalid();
        if (value.length > FORM_LIMITS.text)
          throw new BadRequestException(
            `Keep "${field.label}" to ${FORM_LIMITS.text} characters`,
          );
        break;
      case 'NUMBER':
        if (
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          Math.abs(value) > 1e12
        )
          throw invalid();
        break;
      case 'DROPDOWN':
        if (typeof value !== 'string' || !field.options?.includes(value))
          throw invalid();
        break;
      case 'DATE':
        if (typeof value !== 'string' || !validDate(value)) throw invalid();
        break;
      case 'CHECKBOX':
        if (value !== true) throw invalid();
        break;
    }
    result[field.key] = value;
  }
  return result;
}

/** The category's current form, or null when it asks no questions. */
export async function currentForm(db: Database, categoryId: number) {
  const version = await db.categoryFormVersion.findFirst({
    where: { categoryId },
    orderBy: { version: 'desc' },
    select: { id: true, version: true, fields: true },
  });
  if (!version) return null;
  const fields = storedFields(version.fields);
  return fields.length ? { ...version, fields } : null;
}

export const FORM_CHANGED =
  'The form for this category changed. Review the questions and submit again.';

/**
 * Resolves which form a request answers and validates the answers. The client
 * names the version it showed; if the category's current form differs, the
 * request is refused instead of being checked against questions nobody saw.
 */
export async function answersForCurrentForm(
  db: Database,
  categoryId: number,
  formVersionId: number | null | undefined,
  answers: unknown,
) {
  const form = await currentForm(db, categoryId);
  if (!form) {
    if (formVersionId) throw new ConflictException(FORM_CHANGED);
    if (isRecord(answers) && Object.keys(answers).length)
      throw new BadRequestException('This category has no form questions');
    return null;
  }
  if (formVersionId !== form.id) throw new ConflictException(FORM_CHANGED);
  return { form, answers: validateAnswers(form.fields, answers) };
}

/** Compares answer sets regardless of key order (jsonb reorders keys). */
export function sameAnswers(a: Prisma.JsonValue, b: FormAnswers) {
  if (!isRecord(a)) return false;
  const keys = Object.keys(b);
  return (
    Object.keys(a).length === keys.length &&
    keys.every((key) => a[key] === b[key])
  );
}

/** Presents one stored answer set as a list of question/answer pairs. */
export function presentSubmission(submission: {
  id: number;
  answers: Prisma.JsonValue;
  createdAt: Date;
  supersededAt: Date | null;
  formVersion: {
    id: number;
    version: number;
    fields: Prisma.JsonValue;
    category: { id: number; name: string };
  };
}) {
  const answers = isRecord(submission.answers) ? submission.answers : {};
  const fields = storedFields(submission.formVersion.fields);
  return {
    id: submission.id,
    formVersionId: submission.formVersion.id,
    version: submission.formVersion.version,
    category: submission.formVersion.category,
    submittedAt: submission.createdAt,
    supersededAt: submission.supersededAt,
    fields,
    answers: answers as FormAnswers,
  };
}

export const submissionInclude = {
  formVersion: {
    select: {
      id: true,
      version: true,
      fields: true,
      category: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.TicketFormSubmissionInclude;
