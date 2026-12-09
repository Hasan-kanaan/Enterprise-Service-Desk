import { toast } from 'sonner'
import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import api from '@/services/api'
import { AdminDialog } from './AdminDialog'
import { formFieldTypes, type FormField, type FormFieldType } from '@/types/tickets'

export type CategoryWithForm = {
  id: number
  name: string
  archivedAt: string | null
  hint?: string | null
  form?: { id: number; version: number; fields: FormField[]; createdAt: string } | null
  /** Line manager approval before support starts; null for none. */
  approvalRule?: 'PRIMARY' | 'ANY' | 'ALL' | null
}

const typeLabels: Record<FormFieldType, string> = {
  TEXT: 'Text',
  NUMBER: 'Number',
  DROPDOWN: 'Dropdown',
  DATE: 'Date',
  CHECKBOX: 'Checkbox',
}

type Draft = {
  id: string
  label: string
  type: FormFieldType
  required: boolean
  helpText: string
  options: string
}

const toDraft = (field: FormField, index: number): Draft => ({
  id: `${field.key}-${index}`,
  label: field.label,
  type: field.type,
  required: field.required,
  helpText: field.helpText ?? '',
  options: (field.options ?? []).join('\n'),
})

const optionList = (value: string) =>
  value
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)

function problem(fields: Draft[]) {
  const labels = new Set<string>()
  for (const [index, field] of fields.entries()) {
    const label = field.label.trim()
    if (!label) return `Question ${index + 1} needs a label.`
    if (labels.has(label.toLowerCase()))
      return `Two questions are labelled "${label}".`
    labels.add(label.toLowerCase())
    if (field.type === 'DROPDOWN') {
      const options = optionList(field.options)
      if (!options.length) return `"${label}" needs at least one choice.`
      if (new Set(options.map((o) => o.toLowerCase())).size !== options.length)
        return `"${label}" repeats a choice.`
    }
  }
  return ''
}

/** Edits a category's hint and request form; saving changed questions adds a form version. */
export function CategoryFormEditor({
  category,
  onClose,
  onReload,
}: {
  category: CategoryWithForm
  onClose: () => void
  onReload: () => void
}) {
  const [hint, setHint] = useState(category.hint ?? '')
  const [fields, setFields] = useState<Draft[]>(
    (category.form?.fields ?? []).map(toDraft),
  )
  const issue = problem(fields)
  const update = (id: string, change: Partial<Draft>) =>
    setFields((list) =>
      list.map((field) => (field.id === id ? { ...field, ...change } : field)),
    )
  const move = (index: number, by: number) =>
    setFields((list) => {
      const next = [...list]
      const [item] = next.splice(index, 1)
      next.splice(index + by, 0, item)
      return next
    })
  return (
    <AdminDialog
      presentation="drawer"
      title={`Request form: ${category.name}`}
      onClose={onClose}
      onReload={onReload}
      valid={!issue}
      onDone={() => {
        toast.success('Request form saved')
        onReload()
      }}
      submit={() =>
        api.put(`/ticket-configuration/categories/${category.id}/form`, {
          hint: hint.trim() || null,
          fields: fields.map((field) => ({
            label: field.label.trim(),
            type: field.type,
            required: field.required,
            helpText: field.helpText.trim() || undefined,
            ...(field.type === 'DROPDOWN'
              ? { options: optionList(field.options) }
              : {}),
          })),
        })
      }
    >
      <label className="field">
        Hint for requesters <span className="muted">(optional)</span>
        <textarea
          rows={2}
          maxLength={500}
          value={hint}
          placeholder="For example: Use this for new or replacement laptops, monitors and docks."
          onChange={(event) => setHint(event.target.value)}
        />
      </label>
      <p className="small muted">
        Shown under the category when someone picks it. The AI assistant also
        reads it to choose the right category.
      </p>
      <h3 className="form-editor-heading">Questions</h3>
      <p className="small muted">
        Requesters answer these when they choose this category.
        {category.form
          ? ` Currently version ${category.form.version}. Saving changed questions creates version ${category.form.version + 1}; existing tickets keep the questions they were asked.`
          : ' No questions yet.'}
      </p>
      <ol className="form-editor-list">
        {fields.map((field, index) => (
          <li key={field.id} className="form-editor-item">
            <div className="form-editor-row">
              <label className="field">
                Question {index + 1}
                <input
                  value={field.label}
                  maxLength={120}
                  required
                  onChange={(event) =>
                    update(field.id, { label: event.target.value })
                  }
                />
              </label>
              <label className="field">
                Type
                <select
                  value={field.type}
                  onChange={(event) =>
                    update(field.id, {
                      type: event.target.value as FormFieldType,
                    })
                  }
                >
                  {formFieldTypes.map((type) => (
                    <option key={type} value={type}>
                      {typeLabels[type]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {field.type === 'DROPDOWN' && (
              <label className="field">
                Choices, one per line
                <textarea
                  rows={3}
                  value={field.options}
                  onChange={(event) =>
                    update(field.id, { options: event.target.value })
                  }
                />
              </label>
            )}
            <label className="field">
              Help text <span className="muted">(optional)</span>
              <input
                value={field.helpText}
                maxLength={200}
                onChange={(event) =>
                  update(field.id, { helpText: event.target.value })
                }
              />
            </label>
            <div className="form-editor-actions">
              <label className="check-option">
                <input
                  type="checkbox"
                  checked={field.required}
                  onChange={(event) =>
                    update(field.id, { required: event.target.checked })
                  }
                />
                {field.type === 'CHECKBOX'
                  ? 'Must be ticked'
                  : 'Required'}
              </label>
              <span className="button-row">
                <button
                  type="button"
                  className="button secondary admin-row-icon-action"
                  aria-label={`Move question ${index + 1} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="button secondary admin-row-icon-action"
                  aria-label={`Move question ${index + 1} down`}
                  disabled={index === fields.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="button secondary admin-row-icon-action"
                  aria-label={`Remove question ${index + 1}`}
                  onClick={() =>
                    setFields((list) => list.filter((f) => f.id !== field.id))
                  }
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </span>
            </div>
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="button secondary"
        disabled={fields.length >= 30}
        onClick={() =>
          setFields((list) => [
            ...list,
            {
              id: crypto.randomUUID(),
              label: '',
              type: 'TEXT',
              required: false,
              helpText: '',
              options: '',
            },
          ])
        }
      >
        <Plus size={16} aria-hidden="true" /> Add question
      </button>
      {issue && fields.length > 0 && (
        <p className="field-error" role="status">
          {issue}
        </p>
      )}
    </AdminDialog>
  )
}
