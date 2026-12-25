import { toast } from 'sonner'
import { useId, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { NativeSelect } from './ui/native-select'
import { Switch } from './ui/switch'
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
  /** Dropdown choices, as chips. */
  options: string[]
}

const toDraft = (field: FormField, index: number): Draft => ({
  id: `${field.key}-${index}`,
  label: field.label,
  type: field.type,
  required: field.required,
  helpText: field.helpText ?? '',
  options: field.options ?? [],
})

const optionList = (options: string[]) => options.map((item) => item.trim()).filter(Boolean)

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
      const seen = new Set<string>()
      for (const option of options) {
        if (seen.has(option.toLowerCase())) return `"${label}" has the choice "${option}" twice.`
        seen.add(option.toLowerCase())
      }
    }
  }
  return ''
}

/** Dropdown choices as removable chips, then an "Add choice" chip (Enter adds). */
function Choices({ question, options, onChange }: { question: number; options: string[]; onChange: (options: string[]) => void }) {
  const [text, setText] = useState('')
  const add = () => {
    const value = text.trim()
    if (!value) return
    onChange([...options, value])
    setText('')
  }
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Choices for question ${question}`}>
      {options.map((option, index) => (
        <span key={`${option}-${index}`} className="inline-flex h-8 max-w-[220px] items-center gap-1 rounded-full border border-border bg-card pr-1 pl-3 text-small">
          <span className="truncate" title={option}>{option}</span>
          <button
            type="button"
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-muted-foreground hover:bg-surface-3 hover:text-foreground"
            aria-label={`Remove choice ${option}`}
            onClick={() => onChange(options.filter((_, at) => at !== index))}
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </span>
      ))}
      <span className="inline-flex h-8 items-center gap-1 rounded-full border border-dashed border-input pr-1 pl-3">
        <input
          className="w-[110px] border-0 bg-transparent p-0 text-small text-foreground outline-none placeholder:text-placeholder"
          aria-label={`Add a choice to question ${question}`}
          placeholder="Add choice"
          maxLength={100}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            add()
          }}
        />
        <button
          type="button"
          className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-primary hover:bg-primary-soft disabled:opacity-40"
          aria-label={`Add choice to question ${question}`}
          disabled={!text.trim()}
          onClick={add}
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </button>
      </span>
    </div>
  )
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
  const ids = useId()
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
      width={500}
      title="Request form"
      description={category.name}
      submitLabel="Save form"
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
      <div className="grid gap-1.5">
        <label htmlFor={`${ids}-hint`} className="flex items-center gap-2 text-label">
          Hint for requesters
          <span className="rounded-sm bg-surface-3 px-1.5 py-px text-caption font-normal text-muted-foreground">Optional</span>
        </label>
        <textarea
          id={`${ids}-hint`}
          aria-describedby={`${ids}-hint-note`}
          className="min-h-[72px] w-full resize-y rounded-md border border-input bg-surface-2 px-3 py-2 text-body text-foreground outline-none placeholder:text-placeholder focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          maxLength={500}
          value={hint}
          placeholder="For example: Use this for new or replacement laptops, monitors and docks."
          onChange={(event) => setHint(event.target.value)}
        />
        <p id={`${ids}-hint-note`} className="m-0 text-caption text-muted-foreground">
          Shown when someone picks this category. The AI also uses it to suggest categories.
        </p>
      </div>
      <div className="grid gap-1">
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-h2">Questions</h2>
          {category.form && <Badge tone="info">Version {category.form.version}</Badge>}
        </div>
        <p className="m-0 text-caption text-muted-foreground">
          {category.form
            ? `Saving changes creates version ${category.form.version + 1}. Existing tickets keep their questions.`
            : fields.length
              ? 'Saving creates the first version of this form.'
              : 'No questions yet.'}
        </p>
      </div>
      {fields.length > 0 && (
        <ol className="m-0 grid list-none gap-3 p-0">
          {fields.map((field, index) => (
            <li key={field.id} className="grid gap-3 rounded-[10px] border border-border bg-surface-2 p-3">
              <div className="flex items-center gap-2">
                <span className="w-7 shrink-0 text-center text-label text-muted-foreground" aria-hidden="true">
                  {index + 1}
                </span>
                <Input
                  className="min-w-0 flex-1 bg-card"
                  aria-label={`Question ${index + 1}`}
                  placeholder="Question"
                  value={field.label}
                  maxLength={120}
                  required
                  onChange={(event) => update(field.id, { label: event.target.value })}
                />
                <NativeSelect
                  wrapperClassName="w-[130px] shrink-0"
                  className="bg-card"
                  aria-label={`Type of question ${index + 1}`}
                  value={field.type}
                  onChange={(event) => update(field.id, { type: event.target.value as FormFieldType })}
                >
                  {formFieldTypes.map((type) => (
                    <option key={type} value={type}>
                      {typeLabels[type]}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="grid gap-3 pl-9">
                {field.type === 'DROPDOWN' && (
                  <Choices question={index + 1} options={field.options} onChange={(options) => update(field.id, { options })} />
                )}
                <Input
                  className="bg-card"
                  aria-label={`Help text for question ${index + 1}`}
                  placeholder="Help text (optional)"
                  value={field.helpText}
                  maxLength={200}
                  onChange={(event) => update(field.id, { helpText: event.target.value })}
                />
                <div className="flex items-center justify-between gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-small">
                    <Switch
                      checked={field.required}
                      onCheckedChange={(checked) => update(field.id, { required: checked })}
                    />
                    {field.type === 'CHECKBOX' ? 'Must be ticked' : 'Required'}
                  </label>
                  <span className="flex items-center">
                    <Button type="button" variant="ghost" size="icon-touch" aria-label={`Move question ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)}>
                      <ArrowUp />
                    </Button>
                    <Button type="button" variant="ghost" size="icon-touch" aria-label={`Move question ${index + 1} down`} disabled={index === fields.length - 1} onClick={() => move(index, 1)}>
                      <ArrowDown />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-touch"
                      className="text-danger hover:text-danger"
                      aria-label={`Remove question ${index + 1}`}
                      onClick={() => setFields((list) => list.filter((f) => f.id !== field.id))}
                    >
                      <Trash2 />
                    </Button>
                  </span>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
      <button
        type="button"
        className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed border-input bg-transparent text-label text-primary hover:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-50"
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
              options: [],
            },
          ])
        }
      >
        <Plus className="size-4" aria-hidden="true" /> Add question
      </button>
      {issue && fields.length > 0 && (
        <p className="m-0 text-small text-danger" role="status">
          {issue}
        </p>
      )}
    </AdminDialog>
  )
}
