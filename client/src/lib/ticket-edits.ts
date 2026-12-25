import type { FormAnswers, TicketInput } from '@/types/tickets'

export type EditField =
  | 'title'
  | 'description'
  | 'category'
  | 'regions'
  | 'departments'
  | 'tags'
  | `answer:${string}`
export type TicketEdit = Partial<TicketInput> & { base: Partial<TicketInput> }

const wholeFields = ['title', 'description', 'regions', 'departments', 'tags'] as const
const isAnswer = (field: EditField): field is `answer:${string}` => field.startsWith('answer:')
const answersOf = (values: TicketInput): FormAnswers => values.formAnswers ?? {}
const answerOf = (values: TicketInput, field: EditField) => {
  const value = answersOf(values)[field.slice('answer:'.length)]
  const given = typeof value === 'string' ? value.trim() : value
  return given === undefined || given === '' || given === false ? null : given
}
const sameIds = (a: number[], b: number[]) => a.length === b.length && a.every((id) => b.includes(id))

export function sameField(field: EditField, a: TicketInput, b: TicketInput) {
  switch (field) {
    case 'title':
      return a.title.trim() === b.title.trim()
    case 'description':
      return a.description.trim() === b.description.trim()
    case 'category':
      return a.categoryId === b.categoryId
    case 'regions':
      return a.allRegions === b.allRegions && (a.allRegions || sameIds(a.affectedRegionIds, b.affectedRegionIds))
    case 'departments':
      return (
        a.allDepartments === b.allDepartments &&
        (a.allDepartments || sameIds(a.affectedDepartmentIds, b.affectedDepartmentIds))
      )
    case 'tags':
      return sameIds(a.tagIds, b.tagIds)
    default:
      return answerOf(a, field) === answerOf(b, field)
  }
}

export function takeField(field: EditField, from: TicketInput, to: TicketInput): TicketInput {
  switch (field) {
    case 'title':
      return { ...to, title: from.title }
    case 'description':
      return { ...to, description: from.description }
    case 'category':
      return {
        ...to,
        categoryId: from.categoryId,
        formVersionId: from.formVersionId,
        formAnswers: from.formAnswers,
      }
    case 'regions':
      return { ...to, allRegions: from.allRegions, affectedRegionIds: from.affectedRegionIds }
    case 'departments':
      return { ...to, allDepartments: from.allDepartments, affectedDepartmentIds: from.affectedDepartmentIds }
    case 'tags':
      return { ...to, tagIds: from.tagIds }
    default: {
      const key = field.slice('answer:'.length)
      const answers = { ...answersOf(to) }
      const value = answersOf(from)[key]
      if (value === undefined) delete answers[key]
      else answers[key] = value
      return { ...to, formAnswers: answers }
    }
  }
}

const answerFields = (...values: TicketInput[]) =>
  [...new Set(values.flatMap((item) => Object.keys(answersOf(item))))].map((key): EditField => `answer:${key}`)

const answersDiffer = (a: TicketInput, b: TicketInput) =>
  answerFields(a, b).some((field) => !sameField(field, a, b))

export function catchUp(base: TicketInput, mine: TicketInput, latest: TicketInput) {
  const taken: EditField[] = []
  const settle = (field: EditField) => {
    if (sameField(field, latest, base)) return
    if (sameField(field, mine, base)) {
      mine = takeField(field, latest, mine)
      base = takeField(field, latest, base)
      taken.push(field)
    } else if (sameField(field, mine, latest)) base = takeField(field, latest, base)
  }
  wholeFields.forEach(settle)
  if (!sameField('category', latest, base)) {
    if (sameField('category', mine, latest))
      base = { ...takeField('category', latest, base), formAnswers: {} }
    else if (sameField('category', mine, base) && !answersDiffer(mine, base)) {
      mine = takeField('category', latest, mine)
      base = takeField('category', latest, base)
      taken.push('category')
    }
  }
  if (sameField('category', latest, base)) {
    if (sameField('category', mine, base)) answerFields(latest, base).forEach(settle)
    else base = takeField('category', latest, base)
  }
  return { base, mine, taken }
}

export function openConflicts(base: TicketInput, latest: TicketInput): EditField[] {
  const fields: EditField[] = wholeFields.filter((field) => !sameField(field, latest, base))
  if (!sameField('category', latest, base)) return [...fields, 'category']
  return [...fields, ...answerFields(latest, base).filter((field) => !sameField(field, latest, base))]
}

export function ownChanges(base: TicketInput, mine: TicketInput): TicketEdit | null {
  const edit: TicketEdit = { base: {} }
  const send = (...keys: (keyof TicketInput)[]) => {
    for (const key of keys) {
      Object.assign(edit, { [key]: mine[key] })
      Object.assign(edit.base, { [key]: base[key] })
    }
  }
  if (!sameField('title', base, mine)) send('title')
  if (!sameField('description', base, mine)) send('description')
  if (!sameField('regions', base, mine)) send('allRegions', 'affectedRegionIds')
  if (!sameField('departments', base, mine)) send('allDepartments', 'affectedDepartmentIds')
  if (!sameField('tags', base, mine)) send('tagIds')
  const moved = !sameField('category', base, mine)
  if (moved || answersDiffer(base, mine)) {
    edit.base.categoryId = base.categoryId
    if (moved) edit.categoryId = mine.categoryId
    edit.formVersionId = mine.formVersionId
    edit.formAnswers = answersOf(mine)
    if (!moved) edit.base.formAnswers = answersOf(base)
  }
  return Object.keys(edit).length > 1 ? edit : null
}

export const historyField = (field: EditField) => (isAnswer(field) ? 'ANSWER' : field.toUpperCase())
