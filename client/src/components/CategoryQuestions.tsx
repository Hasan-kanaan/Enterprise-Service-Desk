import type { ReactNode } from 'react'
import type {
  FormAnswerValue,
  FormAnswers,
  FormField,
} from '@/types/tickets'
import { formatAnswer } from './category-answers'

export function CategoryQuestions({
  fields,
  answers,
  problems,
  onChange,
  idPrefix = 'question',
  renderNote,
}: {
  fields: FormField[]
  answers: FormAnswers
  problems: Record<string, string>
  onChange: (key: string, value: FormAnswerValue | undefined) => void
  idPrefix?: string
  renderNote?: (field: FormField) => ReactNode
}) {
  return (
    <div className="category-questions">
      {fields.map((field) => {
        const id = `${idPrefix}-${field.key}`
        const problem = problems[field.key]
        const describedBy =
          [field.helpText ? `${id}-help` : '', problem ? `${id}-error` : '']
            .filter(Boolean)
            .join(' ') || undefined
        const value = answers[field.key]
        const common = {
          id,
          'aria-required': field.required,
          'aria-invalid': !!problem,
          'aria-describedby': describedBy,
        }
        const label = (
          <>
            {field.label}
            {field.required ? ' *' : <span className="muted"> (optional)</span>}
          </>
        )
        return (
          <div key={field.key} className="category-question" data-edit-field={`answer:${field.key}`}>
            {field.type === 'CHECKBOX' ? (
              <label className="check-option" htmlFor={id}>
                <input
                  {...common}
                  type="checkbox"
                  checked={value === true}
                  onChange={(event) => onChange(field.key, event.target.checked)}
                />
                {label}
              </label>
            ) : (
              <label className="field" htmlFor={id}>
                {label}
                {field.type === 'DROPDOWN' ? (
                  <select
                    {...common}
                    value={typeof value === 'string' ? value : ''}
                    onChange={(event) =>
                      onChange(field.key, event.target.value || undefined)
                    }
                  >
                    <option value="">Choose…</option>
                    {field.options?.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                ) : field.type === 'NUMBER' ? (
                  <input
                    {...common}
                    type="number"
                    inputMode="decimal"
                    value={typeof value === 'number' ? value : ''}
                    onChange={(event) =>
                      onChange(
                        field.key,
                        event.target.value === ''
                          ? undefined
                          : Number(event.target.value),
                      )
                    }
                  />
                ) : field.type === 'DATE' ? (
                  <input
                    {...common}
                    type="date"
                    value={typeof value === 'string' ? value : ''}
                    onChange={(event) =>
                      onChange(field.key, event.target.value || undefined)
                    }
                  />
                ) : (
                  <input
                    {...common}
                    maxLength={1000}
                    value={typeof value === 'string' ? value : ''}
                    onChange={(event) => onChange(field.key, event.target.value)}
                  />
                )}
              </label>
            )}
            {field.helpText && (
              <p id={`${id}-help`} className="small muted">
                {field.helpText}
              </p>
            )}
            {problem && (
              <p id={`${id}-error`} className="field-error">
                {problem}
              </p>
            )}
            {renderNote?.(field)}
          </div>
        )
      })}
    </div>
  )
}

/** Read-only list of a ticket's answers, for the ticket page. */
export function AnswerList({
  fields,
  answers,
}: {
  fields: FormField[]
  answers: FormAnswers
}) {
  return (
    <dl className="answer-list m-0 grid gap-2 text-small">
      {fields.map((field) => {
        const value = answers[field.key]
        return (
          <div key={field.key} className="grid gap-x-4 gap-y-0.5 sm:grid-cols-[minmax(8rem,38%)_1fr]">
            <dt className="text-muted-foreground">{field.label}</dt>
            <dd className={`m-0 whitespace-pre-wrap [overflow-wrap:anywhere] ${value === undefined ? 'text-muted-foreground' : ''}`}>
              {formatAnswer(field, value)}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
