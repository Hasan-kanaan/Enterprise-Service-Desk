import { ConflictException } from '@nestjs/common';
import type { Prisma, TicketField } from '../../generated/prisma/client';
import type { UpdateTicketDto } from './dto/update-ticket.dto';
import type { FormAnswers, FormField } from './category-forms';

type Database = Prisma.TransactionClient;
type Scope = { all: boolean; ids: number[] };
type Answers = Record<string, unknown>;

export type EditedTicket = {
  id: number;
  title: string;
  description: string;
  categoryId: number;
  priority: string;
  regions: Scope;
  departments: Scope;
  tagIds: number[];
  form: { fields: FormField[]; answers: Answers } | null;
};

const FIELD_NAMES: Record<string, string> = {
  title: 'title',
  description: 'description',
  category: 'category',
  priority: 'priority',
  regions: 'regions',
  departments: 'departments',
  tags: 'tags',
};

const sameIds = (a: number[], b: number[]) =>
  a.length === b.length && a.every((id) => b.includes(id));
export const sameScope = (a: Scope, b: Scope) =>
  a.all === b.all && (a.all || sameIds(a.ids, b.ids));
const answered = (value: unknown) => {
  const given = typeof value === 'string' ? value.trim() : value;
  return given === undefined || given === '' || given === false ? null : given;
};
const sameAnswer = (a: unknown, b: unknown) => answered(a) === answered(b);

const equal = <T>(a: T, b: T) => a === b;

function settle<T>(
  field: string,
  started: T | undefined,
  wanted: T | undefined,
  current: T,
  same: (a: T, b: T) => boolean,
  conflicts: string[],
) {
  if (wanted === undefined || started === undefined) return wanted;
  if (same(wanted, started)) return undefined;
  if (!same(current, started) && !same(current, wanted)) conflicts.push(field);
  return wanted;
}

const scopeOf = (all?: boolean, ids?: number[]): Scope | undefined =>
  all === undefined && ids === undefined
    ? undefined
    : { all: all ?? false, ids: ids ?? [] };

export function keepOnlyOwnChanges(ticket: EditedTicket, dto: UpdateTicketDto) {
  const base = dto.base!;
  const conflicts: string[] = [];
  const own: UpdateTicketDto = {};
  const title = settle(
    'title',
    base.title,
    dto.title,
    ticket.title,
    equal,
    conflicts,
  );
  if (title !== undefined) own.title = title;
  const description = settle(
    'description',
    base.description,
    dto.description,
    ticket.description,
    equal,
    conflicts,
  );
  if (description !== undefined) own.description = description;
  const categoryId = settle(
    'category',
    base.categoryId,
    dto.categoryId,
    ticket.categoryId,
    equal,
    conflicts,
  );
  if (categoryId !== undefined) own.categoryId = categoryId;
  const priority = settle(
    'priority',
    base.priority as string | undefined,
    dto.priority as string | undefined,
    ticket.priority,
    equal,
    conflicts,
  );
  if (priority !== undefined) own.priority = dto.priority;
  if (
    settle(
      'regions',
      scopeOf(base.allRegions, base.affectedRegionIds),
      scopeOf(dto.allRegions, dto.affectedRegionIds),
      ticket.regions,
      sameScope,
      conflicts,
    )
  ) {
    own.allRegions = dto.allRegions;
    own.affectedRegionIds = dto.affectedRegionIds;
  }
  if (
    settle(
      'departments',
      scopeOf(base.allDepartments, base.affectedDepartmentIds),
      scopeOf(dto.allDepartments, dto.affectedDepartmentIds),
      ticket.departments,
      sameScope,
      conflicts,
    )
  ) {
    own.allDepartments = dto.allDepartments;
    own.affectedDepartmentIds = dto.affectedDepartmentIds;
  }
  const tagIds = settle(
    'tags',
    base.tagIds,
    dto.tagIds,
    ticket.tagIds,
    sameIds,
    conflicts,
  );
  if (tagIds !== undefined) own.tagIds = tagIds;
  keepOwnAnswers(ticket, dto, own, conflicts);
  return { own, conflicts: [...new Set(conflicts)] };
}

function keepOwnAnswers(
  ticket: EditedTicket,
  dto: UpdateTicketDto,
  own: UpdateTicketDto,
  conflicts: string[],
) {
  if (dto.formAnswers === undefined) return;
  const answers = () => {
    own.formAnswers = dto.formAnswers;
    own.formVersionId = dto.formVersionId;
  };
  const movedByOthers =
    dto.base!.categoryId !== undefined &&
    dto.base!.categoryId !== ticket.categoryId;
  if (own.categoryId !== undefined && own.categoryId !== ticket.categoryId)
    return answers();
  if (dto.base!.formAnswers === undefined) return answers();
  const wanted: Answers = dto.formAnswers;
  const started: Answers =
    movedByOthers && own.categoryId ? {} : dto.base!.formAnswers;
  const current = ticket.form?.answers ?? {};
  const changed = [
    ...new Set([...Object.keys(wanted), ...Object.keys(started)]),
  ].filter((key) => !sameAnswer(wanted[key], started[key]));
  if (!changed.length) return;
  if (movedByOthers && !own.categoryId) {
    conflicts.push('category');
    return;
  }
  const merged: Answers = { ...current };
  for (const key of changed) {
    if (
      !sameAnswer(current[key], started[key]) &&
      !sameAnswer(current[key], wanted[key])
    )
      conflicts.push(`answer:${key}`);
    if (wanted[key] === undefined) delete merged[key];
    else merged[key] = wanted[key];
  }
  own.formAnswers = merged;
  own.formVersionId = dto.formVersionId;
}

const HISTORY_FIELDS: Record<string, TicketField> = {
  title: 'TITLE',
  description: 'DESCRIPTION',
  category: 'CATEGORY',
  regions: 'REGIONS',
  departments: 'DEPARTMENTS',
  tags: 'TAGS',
};

export async function refuseConflicts(
  db: Database,
  ticket: EditedTicket,
  fields: string[],
): Promise<never> {
  const question = (field: string) =>
    ticket.form?.fields.find(({ key }) => `answer:${key}` === field)?.label;
  const conflicts = await Promise.all(
    fields.map(async (field) => {
      const select = {
        createdAt: true,
        changedBy: { select: { id: true, displayName: true } },
      } as const;
      const latest = {
        orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
        select,
      };
      const change =
        field === 'priority'
          ? await db.ticketPriorityChange.findFirst({
              where: { ticketId: ticket.id },
              ...latest,
            })
          : await db.ticketChange.findFirst({
              where: {
                ticketId: ticket.id,
                field: HISTORY_FIELDS[field] ?? 'ANSWER',
                ...(field in HISTORY_FIELDS
                  ? {}
                  : { question: question(field) ?? null }),
              },
              ...latest,
            });
      return {
        field,
        name: FIELD_NAMES[field] ?? `answer to "${question(field) ?? field}"`,
        changedBy: change?.changedBy ?? null,
        changedAt: change?.createdAt ?? null,
      };
    }),
  );
  const people = [
    ...new Set(
      conflicts.map(({ changedBy }) => changedBy?.displayName ?? 'Someone'),
    ),
  ];
  throw new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: 'TICKET_FIELDS_CHANGED',
    message: `${inWords(people)} also changed the ${inWords(conflicts.map(({ name }) => name))}. Choose which version to keep. Nothing was saved yet.`,
    conflicts: conflicts.map(({ field, changedBy, changedAt }) => ({
      field,
      changedBy,
      changedAt,
    })),
  });
}

function inWords(items: string[]) {
  return items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export type RecordedChange = Pick<
  Prisma.TicketChangeCreateManyInput,
  'field' | 'question' | 'before' | 'after'
>;

const answerText = (value: unknown) => {
  const given = answered(value);
  if (given === true) return 'Yes';
  return typeof given === 'string' || typeof given === 'number'
    ? String(given)
    : null;
};

export function answerChanges(
  fields: FormField[],
  before: Answers,
  after: FormAnswers,
): RecordedChange[] {
  return fields
    .filter(({ key }) => !sameAnswer(before[key], after[key]))
    .map(({ key, label }) => ({
      field: 'ANSWER',
      question: label,
      before: answerText(before[key]),
      after: answerText(after[key]),
    }));
}

export const namesText = (
  { all, ids }: Scope,
  names: Map<number, string>,
  allText: string,
) =>
  all
    ? allText
    : ids
        .map((id) => names.get(id))
        .filter((name) => name !== undefined)
        .sort((a, b) => a.localeCompare(b))
        .join(', ') || null;
