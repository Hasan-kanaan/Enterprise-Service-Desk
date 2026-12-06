import type {
  FormAnswerValue,
  FormAnswers,
  FormField,
} from '@/types/tickets'

/** Client-side checks mirror the server's, which remain the authority. */
export function answerProblems(fields: FormField[], answers: FormAnswers) {
  const problems: Record<string, string> = {}
  for (const field of fields) {
    const value = answers[field.key]
    const empty =
      value === undefined ||
      value === '' ||
      (typeof value === 'string' && !value.trim()) ||
      (field.type === 'CHECKBOX' && value !== true)
    if (empty) {
      if (field.required)
        problems[field.key] =
          field.type === 'CHECKBOX' ? 'Tick this box to continue.' : 'Answer this question.'
      continue
    }
    if (field.type === 'TEXT' && String(value).length > 1000)
      problems[field.key] = 'Use no more than 1,000 characters.'
    if (field.type === 'NUMBER' && (typeof value !== 'number' || !Number.isFinite(value)))
      problems[field.key] = 'Enter a number.'
    if (field.type === 'DROPDOWN' && !field.options?.includes(String(value)))
      problems[field.key] = 'Choose one of the options.'
  }
  return problems
}

/** Drops answers that no longer fit the shown questions (e.g. after a form change). */
export function fittingAnswers(fields: FormField[], answers: FormAnswers = {}) {
  const kept: FormAnswers = {}
  for (const field of fields) {
    const value = answers[field.key]
    if (value === undefined) continue
    const fits =
      (field.type === 'CHECKBOX' && typeof value === 'boolean') ||
      (field.type === 'NUMBER' && typeof value === 'number') ||
      (field.type === 'DROPDOWN' && field.options?.includes(String(value))) ||
      ((field.type === 'TEXT' || field.type === 'DATE') && typeof value === 'string')
    if (fits) kept[field.key] = value
  }
  return kept
}

/** Answers to send: trimmed text, empty optional answers left out. */
export function cleanAnswers(fields: FormField[], answers: FormAnswers) {
  const clean: FormAnswers = {}
  for (const field of fields) {
    let value = answers[field.key]
    if (typeof value === 'string') value = value.trim()
    if (value === undefined || value === '') continue
    clean[field.key] = value
  }
  return clean
}

export function formatAnswer(field: FormField, value: FormAnswerValue | undefined) {
  if (value === undefined || value === '') return 'Not answered'
  if (field.type === 'CHECKBOX') return value === true ? 'Yes' : 'No'
  if (field.type === 'DATE' && typeof value === 'string') {
    const [y, m, d] = value.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      dateStyle: 'medium',
    })
  }
  if (field.type === 'NUMBER' && typeof value === 'number')
    return value.toLocaleString()
  return String(value)
}
