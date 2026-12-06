import { toast } from 'sonner'
import { useEffect, useRef, useState } from 'react'
import { AttachmentPicker } from './Attachments'
import { TicketDraftAssistance } from './TicketDraftAssistance'
import { VoiceDictation } from './VoiceDictation'
import { HelpSuggestions } from './HelpSuggestions'
import { CategoryQuestions } from './CategoryQuestions'
import {
  answerProblems,
  cleanAnswers,
  fittingAnswers,
} from './category-answers'
import { useForm, useWatch } from 'react-hook-form'
import type {
  FormAnswers,
  FormSubmission,
  TicketInput,
  TicketOptions,
  TicketPriority,
  NamedOption,
} from '@/types/tickets'
import { ticketPriorities } from '@/types/tickets'

type Props = {
  options: TicketOptions
  existingReferences?: {
    category?: NamedOption
    tags?: NamedOption[]
    affectedRegions?: NamedOption[]
    affectedDepartments?: NamedOption[]
  }
  initial?: TicketInput
  /** The ticket's current answers, when editing. */
  existingForm?: FormSubmission | null
  /** Only the responsible manager or team lead may change priority. */
  canSetPriority?: boolean
  onDraftChange?: (values: TicketInput) => void
  onSave: (values: TicketInput, files?: File[]) => Promise<void>
  allowAttachments?: boolean
  allowAiAssistance?: boolean
  /** Show help articles that might answer the request (new tickets). */
  suggestArticles?: boolean
  onCancel: () => void
  submitLabel: string
  locked?: boolean
}
const blank: TicketInput = {
  title: '',
  description: '',
  categoryId: 0,
  tagIds: [],
  allRegions: false,
  allDepartments: false,
  affectedRegionIds: [],
  affectedDepartmentIds: [],
  formVersionId: null,
  formAnswers: {},
}
export function TicketForm({
  options: activeOptions,
  existingReferences,
  initial,
  existingForm = null,
  canSetPriority = false,
  onDraftChange,
  onSave,
  onCancel,
  submitLabel,
  locked = false,
  allowAttachments = false,
  allowAiAssistance = false,
  suggestArticles = false,
}: Props) {
  const options = {
    ...activeOptions,
    regions: [
      ...activeOptions.regions,
      ...(existingReferences?.affectedRegions ?? [])
        .filter(
          (item) =>
            !activeOptions.regions.some((active) => active.id === item.id),
        )
        .map((item) => ({ ...item, name: `${item.name} (ARCHIVED)` })),
    ],
    departments: [
      ...activeOptions.departments,
      ...(existingReferences?.affectedDepartments ?? [])
        .filter(
          (item) =>
            !activeOptions.departments.some((active) => active.id === item.id),
        )
        .map((item) => ({ ...item, name: `${item.name} (ARCHIVED)` })),
    ],
    categories: [
      ...activeOptions.categories,
      ...(existingReferences?.category &&
      !activeOptions.categories.some(
        (item) => item.id === existingReferences.category!.id,
      )
        ? [
            {
              ...existingReferences.category,
              name: `${existingReferences.category.name} (ARCHIVED)`,
            },
          ]
        : []),
    ],
    tags: [
      ...activeOptions.tags,
      ...(existingReferences?.tags ?? [])
        .filter(
          (item) => !activeOptions.tags.some((active) => active.id === item.id),
        )
        .map((item) => ({ ...item, name: `${item.name} (ARCHIVED)` })),
    ],
  }
  const editing = !!existingReferences
  /** The questions shown for a category: a ticket keeps its own version. */
  const formFor = (categoryId: number | undefined) =>
    existingForm && categoryId === initial?.categoryId
      ? { versionId: existingForm.formVersionId, fields: existingForm.fields }
      : (options.categories.find((item) => item.id === categoryId)?.form ??
        null)
  const startForm = formFor(initial?.categoryId)
  const [defaults] = useState<TicketInput>(() => ({
    ...blank,
    ...initial,
    formVersionId:
      initial?.formVersionId !== undefined
        ? initial.formVersionId
        : (startForm?.versionId ?? null),
    formAnswers: initial?.formAnswers ?? existingForm?.answers ?? {},
  }))
  const [files, setFiles] = useState<File[]>([])
  const [problems, setProblems] = useState<Record<string, string>>({})
  const {
    register,
    subscribe,
    control,
    handleSubmit,
    setValue,
    getValues,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<TicketInput>({ defaultValues: defaults })
  useEffect(() => {
    if (!onDraftChange) return
    return subscribe({
      formState: { values: true },
      callback: ({ values }) => onDraftChange(values),
    })
  }, [subscribe, onDraftChange])
  const values = useWatch({ control })
  const category = options.categories.find(
    (item) => item.id === values.categoryId,
  )
  const shownForm = formFor(values.categoryId)
  const shownVersion = shownForm?.versionId ?? null
  const storedAnswers = (values.formAnswers ?? {}) as FormAnswers
  const answers = shownForm
    ? fittingAnswers(shownForm.fields, storedAnswers)
    : {}
  // The form was edited since these answers were given (e.g. a restored draft).
  const formChanged =
    !!shownForm &&
    values.formVersionId != null &&
    values.formVersionId !== shownVersion &&
    Object.keys(storedAnswers).length > 0
  // Answers are kept per category, so switching back restores them.
  const stash = useRef(new Map<number, FormAnswers>())
  const activeCategory = useRef(defaults.categoryId)
  const switchCategory = (categoryId: number) => {
    const before = activeCategory.current
    if (before === categoryId) return
    stash.current.set(before, (getValues('formAnswers') ?? {}) as FormAnswers)
    const form = formFor(categoryId)
    const restored =
      stash.current.get(categoryId) ??
      (categoryId === initial?.categoryId ? (defaults.formAnswers ?? {}) : {})
    setValue('formAnswers', form ? fittingAnswers(form.fields, restored) : {}, {
      shouldDirty: true,
    })
    setValue('formVersionId', form?.versionId ?? null)
    setProblems({})
    activeCategory.current = categoryId
  }
  const setAnswer = (key: string, value: FormAnswers[string] | undefined) => {
    const next = { ...answers }
    if (value === undefined) delete next[key]
    else next[key] = value
    setValue('formAnswers', next, { shouldDirty: true })
    setValue('formVersionId', shownVersion)
    if (problems[key])
      setProblems((current) => {
        const rest = { ...current }
        delete rest[key]
        return rest
      })
  }
  const selections = (
    field: 'tagIds' | 'affectedRegionIds' | 'affectedDepartmentIds',
    items: NamedOption[],
  ) => (
    <div className="selection-grid">
      {items.map((item) => (
        <label key={item.id} className="check-option">
          <input
            type="checkbox"
            checked={(values[field] ?? []).includes(item.id)}
            onChange={(event) => {
              setValue(
                field,
                event.target.checked
                  ? [...(values[field] ?? []), item.id]
                  : (values[field] ?? []).filter((id) => id !== item.id),
                { shouldDirty: true },
              )
              clearErrors(field)
            }}
          />
          {item.name}
        </label>
      ))}
    </div>
  )
  const submit = handleSubmit(async (input) => {
    if (!input.allRegions && input.affectedRegionIds.length === 0) {
      toast.warning('Select an affected region or choose all regions.')
      setError('affectedRegionIds', {
        message: 'Select an affected region or choose all regions.',
      })
      return
    }
    if (!input.allDepartments && input.affectedDepartmentIds.length === 0) {
      toast.warning('Select an affected department or choose all departments.')
      setError('affectedDepartmentIds', {
        message: 'Select an affected department or choose all departments.',
      })
      return
    }
    const fields = shownForm?.fields ?? []
    const given = fittingAnswers(fields, (input.formAnswers ?? {}) as FormAnswers)
    // A ticket from before its category had questions may leave them blank.
    const optionalLegacy =
      editing &&
      !existingForm &&
      input.categoryId === initial?.categoryId &&
      Object.keys(cleanAnswers(fields, given)).length === 0
    const found = optionalLegacy ? {} : answerProblems(fields, given)
    setProblems(found)
    if (Object.keys(found).length) {
      toast.warning('Answer the required questions about this request.')
      document
        .getElementById(`question-${Object.keys(found)[0]}`)
        ?.focus()
      return
    }
    const payload: TicketInput = { ...input }
    if (!canSetPriority) delete payload.priority
    if (optionalLegacy) {
      delete payload.formAnswers
      delete payload.formVersionId
    } else {
      payload.formVersionId = shownVersion
      payload.formAnswers = cleanAnswers(fields, given)
    }
    await onSave(
      {
        ...payload,
        title: input.title.trim(),
        description: input.description.trim(),
        affectedRegionIds: input.allRegions ? [] : input.affectedRegionIds,
        affectedDepartmentIds: input.allDepartments
          ? []
          : input.affectedDepartmentIds,
      },
      files,
    )
  })
  const questions = shownForm?.fields ?? []
  const categoryField = register('categoryId', {
    valueAsNumber: true,
    validate: (value) =>
      options.categories.some((item) => item.id === value) ||
      'Choose a category.',
  })
  return (
    <form onSubmit={submit} className="ticket-form" noValidate>
      <fieldset disabled={isSubmitting || locked}>
        <div className="form-section">
          <h2>{editing ? 'Request' : 'Describe the problem'}</h2>
          <p>Required fields are marked with *.</p>
          <label className="field" htmlFor="ticket-title">
            Title *{' '}
            <input
              id="ticket-title"
              aria-required="true"
              {...register('title', {
                validate: (value) =>
                  value.trim().length > 0 || 'Enter a title.',
                maxLength: {
                  value: 200,
                  message: 'Use no more than 200 characters.',
                },
              })}
              maxLength={200}
              placeholder="For example, VPN disconnects when I join a call"
              aria-invalid={!!errors.title}
              aria-describedby={errors.title ? 'title-error' : undefined}
            />
          </label>
          {errors.title && (
            <p id="title-error" className="field-error">
              {errors.title.message}
            </p>
          )}
          <label className="field" htmlFor="ticket-description">
            Description *{' '}
            <textarea
              id="ticket-description"
              aria-required="true"
              {...register('description', {
                validate: (value) =>
                  value.trim().length > 0 || 'Describe the issue.',
              })}
              rows={5}
              placeholder="What happened? When did it start? What have you already tried?"
              aria-invalid={!!errors.description}
              aria-describedby={
                errors.description ? 'description-error' : undefined
              }
            />
          </label>
          {errors.description && (
            <p id="description-error" className="field-error">
              {errors.description.message}
            </p>
          )}
          {allowAiAssistance && (
            <div className="ticket-ai-tools" aria-label="Writing tools">
              <VoiceDictation
                disabled={isSubmitting || locked}
                onTranscript={(text) => {
                  const current = getValues('description')
                  setValue(
                    'description',
                    current ? `${current.trimEnd()} ${text}` : text,
                    { shouldDirty: true, shouldValidate: true },
                  )
                }}
              />
              <TicketDraftAssistance
                draft={getValues()}
                getDraft={getValues}
                locked={isSubmitting || locked}
                options={activeOptions}
                onApply={(patch) => {
                  for (const key of Object.keys(patch) as (keyof TicketInput)[]) {
                    setValue(key, patch[key]!, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                  switchCategory(getValues('categoryId'))
                }}
              />
            </div>
          )}
          {suggestArticles && (
            <HelpSuggestions
              text={`${values.title ?? ''} ${values.description ?? ''}`}
            />
          )}
        </div>
        <div className="form-section">
          <h2>What kind of request is it?</h2>
          <div className={canSetPriority ? 'form-columns' : undefined}>
            <div>
              <label className="field" htmlFor="ticket-category">
                Category *
                <select
                  id="ticket-category"
                  aria-required="true"
                  aria-describedby={
                    [
                      category?.hint ? 'category-hint' : '',
                      errors.categoryId ? 'category-error' : '',
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined
                  }
                  {...categoryField}
                  onChange={(event) => {
                    void categoryField.onChange(event)
                    switchCategory(Number(event.target.value))
                  }}
                  aria-invalid={!!errors.categoryId}
                >
                  <option value={0}>Select a category</option>
                  {options.categories.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              {category?.hint && (
                <p id="category-hint" className="category-hint">
                  {category.hint}
                </p>
              )}
              {errors.categoryId && (
                <p id="category-error" className="field-error">
                  {errors.categoryId.message}
                </p>
              )}
            </div>
            {canSetPriority && (
              <label className="field" htmlFor="ticket-priority">
                Priority
                <select id="ticket-priority" {...register('priority')}>
                  {ticketPriorities.map((priority: TicketPriority) => (
                    <option key={priority} value={priority}>
                      {priority[0] + priority.slice(1).toLowerCase()}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {!editing && (
            <p className="small muted">
              The support team sets the priority after reviewing your request.
            </p>
          )}
          {questions.length > 0 && (
            <fieldset className="category-form">
              <legend>About this {category?.name ?? 'request'}</legend>
              {formChanged && (
                <p className="notice warning" role="status">
                  The questions for this category were updated. Check your
                  answers before submitting.
                </p>
              )}
              {editing && !existingForm && values.categoryId === initial?.categoryId && (
                <p className="small muted">
                  This ticket was created before these questions existed.
                  Answering them is optional.
                </p>
              )}
              <CategoryQuestions
                fields={questions}
                answers={answers}
                problems={problems}
                onChange={setAnswer}
              />
            </fieldset>
          )}
        </div>
        <div className="form-section">
          <h2>Where is this happening?</h2>
          <p>Choose the locations and departments experiencing the issue.</p>
          <div className="scope-columns">
            <fieldset className="scope-field">
              <legend>Regions *</legend>
              <label className="check-option">
                <input type="checkbox" {...register('allRegions')} />
                All regions
              </label>
              {!values.allRegions &&
                (options.regions.length ? (
                  selections('affectedRegionIds', options.regions)
                ) : (
                  <p className="muted">
                    No individual regions are available. Choose all regions only
                    if that describes the impact.
                  </p>
                ))}
              {errors.affectedRegionIds && (
                <p className="field-error" role="alert">
                  {errors.affectedRegionIds.message}
                </p>
              )}
            </fieldset>
            <fieldset className="scope-field">
              <legend>Departments *</legend>
              <label className="check-option">
                <input type="checkbox" {...register('allDepartments')} />
                All departments
              </label>
              {!values.allDepartments &&
                (options.departments.length ? (
                  selections('affectedDepartmentIds', options.departments)
                ) : (
                  <p className="muted">
                    No individual departments are available. Choose all
                    departments only if that describes the impact.
                  </p>
                ))}
              {errors.affectedDepartmentIds && (
                <p className="field-error" role="alert">
                  {errors.affectedDepartmentIds.message}
                </p>
              )}
            </fieldset>
          </div>
          {options.tags.length > 0 && (
            <details
              className="optional-fields"
              open={
                (
                  allowAiAssistance
                    ? values.tagIds?.length
                    : initial?.tagIds.length
                )
                  ? true
                  : undefined
              }
            >
              <summary>Tags (optional)</summary>
              <fieldset className="scope-field">
                <legend>
                  Tags <span className="muted">(optional)</span>
                </legend>
                <p className="small muted">
                  Tags are optional labels that help describe and organize the
                  request. They do not determine who can access or work the
                  ticket.
                </p>
                {selections('tagIds', options.tags)}
              </fieldset>
            </details>
          )}
        </div>
        {allowAttachments && (
          <AttachmentPicker
            files={files}
            onChange={setFiles}
            disabled={isSubmitting || locked}
          />
        )}
        <div className="form-footer">
          <button className="button secondary" type="button" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="button primary"
            type="submit"
            disabled={isSubmitting || options.categories.length === 0}
          >
            {isSubmitting ? 'Saving...' : submitLabel}
          </button>
        </div>
      </fieldset>
    </form>
  )
}
