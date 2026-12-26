import { Notice } from '@/components/patterns/Notice'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Check, Info, Plus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { TicketAttachmentPicker } from './Attachments'
import { VoiceDictation } from './VoiceDictation'
import { HelpSuggestions } from './HelpSuggestions'
import { CategoryQuestions } from './CategoryQuestions'
import {
  answerProblems,
  cleanAnswers,
  fittingAnswers,
  formatAnswer,
} from './category-answers'
import { useForm, useWatch } from 'react-hook-form'
import { FieldEditNote, type FieldAuthor } from './FieldEditNote'
import { UnsavedTicketText } from './UnsavedTicketText'
import {
  catchUp,
  historyField,
  openConflicts,
  ownChanges,
  takeField,
  type EditField,
  type TicketEdit,
} from '@/lib/ticket-edits'
import type { TicketViewer } from '@/services/tickets.socket'
import type {
  FormAnswers,
  FormSubmission,
  TicketInput,
  TicketOptions,
  TicketPriority,
  NamedOption,
  TicketChange,
} from '@/types/tickets'
import { ticketPriorities } from '@/types/tickets'
import {
  DESCRIPTION_MAX,
  descriptionCount,
  descriptionProblem,
} from '@/lib/ticket-description'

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
  canSetPriority?: boolean
  onDraftChange?: (values: TicketInput) => void
  onSave?: (values: TicketInput, files?: File[]) => Promise<void>
  onSaveChanges?: (edit: TicketEdit) => Promise<void>
  latest?: TicketInput
  changes?: TicketChange[]
  viewers?: TicketViewer[]
  onEditingField?: (field: string | null) => void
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
function FieldLabel({
  htmlFor,
  id,
  required = false,
  optional = false,
  children,
}: {
  htmlFor?: string
  id?: string
  required?: boolean
  optional?: boolean
  children: ReactNode
}) {
  const Tag = htmlFor ? 'label' : 'span'
  return (
    <Tag id={id} htmlFor={htmlFor} className="flex items-center gap-1 text-label text-foreground">
      {children}
      {required && (
        <span className="text-danger" aria-hidden="true">
          *
        </span>
      )}
      {optional && <span className="text-caption font-normal text-subtle-foreground">Optional</span>}
    </Tag>
  )
}

function FormSection({
  id,
  title,
  description,
  children,
}: {
  id: string
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-4 border-t border-border p-6 first:border-t-0 max-sm:p-4">
      <div className="grid gap-0.5">
        <h2 id={id} className="m-0 text-h2 text-foreground">
          {title}
        </h2>
        {description && <p className="m-0 text-small text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}

const chipShape =
  'inline-flex max-w-full items-center gap-1.5 rounded-full border py-1.5 text-small transition-colors outline-none'
const chipSelected = 'border-primary bg-primary-soft text-primary'

function ToggleChip({
  pressed,
  onToggle,
  children,
}: {
  pressed: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      className={cn(
        chipShape,
        'cursor-pointer border-input bg-surface-2 px-3 text-foreground hover:border-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:pl-2.5 aria-pressed:text-primary',
      )}
    >
      {pressed && <Check className="size-[13px] shrink-0" aria-hidden="true" />}
      <span className="[overflow-wrap:anywhere]">{children}</span>
    </button>
  )
}

export function TicketForm({
  options: activeOptions,
  existingReferences,
  initial,
  existingForm = null,
  canSetPriority = false,
  onDraftChange,
  onSave,
  onSaveChanges,
  latest,
  changes = [],
  viewers = [],
  onEditingField,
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
        .map((item) => ({ ...item, name: `${item.name} (archived)` })),
    ],
    departments: [
      ...activeOptions.departments,
      ...(existingReferences?.affectedDepartments ?? [])
        .filter(
          (item) =>
            !activeOptions.departments.some((active) => active.id === item.id),
        )
        .map((item) => ({ ...item, name: `${item.name} (archived)` })),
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
              name: `${existingReferences.category.name} (archived)`,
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
        .map((item) => ({ ...item, name: `${item.name} (archived)` })),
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
    // Focus is ours: the library focuses the first *registered* field, and
    // Category registers before Title renders (QA m8).
  } = useForm<TicketInput>({ defaultValues: defaults, shouldFocusError: false })
  const formRef = useRef<HTMLFormElement>(null)
  /** Bumped on a failed submit; once the errors render, focus the first. */
  const [focusFirstProblem, setFocusFirstProblem] = useState(0)
  const focusedProblem = useRef(0)
  useEffect(() => {
    if (isSubmitting || focusFirstProblem === focusedProblem.current) return
    focusedProblem.current = focusFirstProblem
    formRef.current
      ?.querySelector<HTMLElement>(
        '[aria-invalid="true"], [data-invalid] button:not(:disabled)',
      )
      ?.focus()
  }, [focusFirstProblem, isSubmitting])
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
  const approvalFirst = !editing && !!category?.needsApproval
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
  const [base, setBase] = useState<TicketInput>(defaults)
  const [seenChange] = useState(() => Math.max(0, ...changes.map((change) => change.id)))
  const [received, setReceived] = useState(latest)
  const [taken, setTaken] = useState<EditField[]>([])
  const [replaced, setReplaced] = useState<Partial<Record<EditField, TicketInput>>>({})
  const fill = (next: TicketInput) => {
    activeCategory.current = next.categoryId
    const now = getValues()
    for (const key of Object.keys(next) as (keyof TicketInput)[])
      if (now[key] !== next[key]) setValue(key, next[key], { shouldDirty: true })
  }
  const receive = useEffectEvent((incoming: TicketInput) => {
    setReceived(incoming)
    const result = catchUp(base, getValues(), incoming)
    fill(result.mine)
    setBase(result.base)
    if (result.taken.length) setTaken((current) => [...new Set([...current, ...result.taken])])
  })
  useEffect(() => {
    if (!latest) return
    const timer = setTimeout(() => receive(latest))
    return () => clearTimeout(timer)
  }, [latest])
  const conflicts = received ? openConflicts(base, received) : []
  const authorOf = (field: EditField): FieldAuthor => {
    const question = field.startsWith('answer:')
      ? existingForm?.fields.find((item) => `answer:${item.key}` === field)?.label
      : null
    const change = changes.find(
      (item) =>
        item.field === historyField(field) && item.question === question && item.id > seenChange,
    )
    return change ? { name: change.changedBy?.displayName ?? 'Former user', at: change.createdAt } : null
  }
  const settleField = (field: EditField, keepMine: boolean) => {
    if (!received) return
    setBase((current) => takeField(field, received, current))
    setTaken((current) => current.filter((item) => item !== field))
    if (keepMine) return
    const mine = getValues()
    setReplaced((current) => ({ ...current, [field]: mine }))
    fill(takeField(field, received, mine))
  }
  const undoField = (field: EditField) => {
    fill(takeField(field, replaced[field]!, getValues()))
    setReplaced((current) => ({ ...current, [field]: undefined }))
  }
  const savedText = (field: EditField) => {
    if (!received) return null
    const list = (all: boolean, allText: string, ids: number[], items: NamedOption[]) =>
      all ? allText : ids.map((id) => items.find((item) => item.id === id)?.name ?? 'Name unavailable').join(', ') || 'None'
    switch (field) {
      case 'title':
        return received.title
      case 'description':
        return received.description
      case 'category':
        return options.categories.find((item) => item.id === received.categoryId)?.name ?? 'Name unavailable'
      case 'regions':
        return list(received.allRegions, 'All regions', received.affectedRegionIds, options.regions)
      case 'departments':
        return list(received.allDepartments, 'All departments', received.affectedDepartmentIds, options.departments)
      case 'tags':
        return list(false, '', received.tagIds, options.tags)
      default: {
        const key = field.slice('answer:'.length)
        const question = existingForm?.fields.find((item) => item.key === key)
        const value = received.formAnswers?.[key]
        return question && value !== undefined ? formatAnswer(question, value) : 'No answer'
      }
    }
  }
  const editNote = (field: EditField, label: string) =>
    editing && (
      <FieldEditNote
        label={label}
        editors={viewers.filter((viewer) => viewer.editing === field).map((viewer) => viewer.displayName)}
        updated={taken.includes(field)}
        conflict={conflicts.includes(field)}
        author={authorOf(field)}
        theirs={savedText(field)}
        onKeepMine={() => settleField(field, true)}
        onUseTheirs={() => settleField(field, false)}
        onUndo={replaced[field] ? () => undoField(field) : undefined}
      />
    )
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
  const tagChoices = (
    <div className="selection-grid">
      {options.tags.map((item) => (
        <label key={item.id} className="check-option">
          <input
            type="checkbox"
            checked={(values.tagIds ?? []).includes(item.id)}
            onChange={(event) => {
              setValue(
                'tagIds',
                event.target.checked
                  ? [...(values.tagIds ?? []), item.id]
                  : (values.tagIds ?? []).filter((id) => id !== item.id),
                { shouldDirty: true },
              )
              clearErrors('tagIds')
            }}
          />
          {item.name}
        </label>
      ))}
    </div>
  )
  const chosenTags = (values.tagIds ?? [])
    .map((id) => options.tags.find((item) => item.id === id))
    .filter((item): item is NamedOption => !!item)
  const removeTag = (id: number) => {
    setValue(
      'tagIds',
      (values.tagIds ?? []).filter((tagId) => tagId !== id),
      { shouldDirty: true },
    )
    clearErrors('tagIds')
  }
  const scopeChips = (
    all: 'allRegions' | 'allDepartments',
    field: 'affectedRegionIds' | 'affectedDepartmentIds',
    label: string,
    allLabel: string,
    items: NamedOption[],
    empty: string,
  ) => {
    const chosen = values[field] ?? []
    const error = errors[field]
    const editField = all === 'allRegions' ? 'regions' : 'departments'
    return (
      <div className="grid min-w-0 gap-2" data-edit-field={editField}>
        <FieldLabel id={`ticket-${field}-label`} required>
          {label}
        </FieldLabel>
        <div
          role="group"
          aria-labelledby={`ticket-${field}-label`}
          aria-describedby={error ? `ticket-${field}-error` : undefined}
          data-invalid={error ? '' : undefined}
          className="flex flex-wrap gap-2"
        >
          <ToggleChip
            pressed={!!values[all]}
            onToggle={() => setValue(all, !values[all], { shouldDirty: true })}
          >
            {allLabel}
          </ToggleChip>
          {!values[all] &&
            items.map((item) => (
              <ToggleChip
                key={item.id}
                pressed={chosen.includes(item.id)}
                onToggle={() => {
                  setValue(
                    field,
                    chosen.includes(item.id)
                      ? chosen.filter((id) => id !== item.id)
                      : [...chosen, item.id],
                    { shouldDirty: true },
                  )
                  clearErrors(field)
                }}
              >
                {item.name}
              </ToggleChip>
            ))}
        </div>
        {!values[all] && items.length === 0 && (
          <p className="m-0 text-small text-muted-foreground">{empty}</p>
        )}
        {error && (
          <p id={`ticket-${field}-error`} className="field-error m-0" role="alert">
            {error.message}
          </p>
        )}
        {editNote(editField, label)}
      </div>
    )
  }
  /**
   * Regions, departments and the category's questions, checked together with
   * the other fields so every problem shows at once (QA m8).
   */
  const otherProblems = (input: TicketInput) => {
    const regions =
      !input.allRegions && input.affectedRegionIds.length === 0
    const departments =
      !input.allDepartments && input.affectedDepartmentIds.length === 0
    if (regions)
      setError('affectedRegionIds', {
        message: 'Select an affected region or choose all regions.',
      })
    if (departments)
      setError('affectedDepartmentIds', {
        message: 'Select an affected department or choose all departments.',
      })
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
    return {
      any: regions || departments || Object.keys(found).length > 0,
      fields,
      given,
      optionalLegacy,
    }
  }
  const showProblems = () => {
    toast.warning('Some details are missing. Check the highlighted fields.')
    setFocusFirstProblem((n) => n + 1)
  }
  const submit = handleSubmit(
    async (input) => {
      if (conflicts.length) {
        toast.warning('Choose which version to keep first.')
        setFocusFirstProblem((n) => n + 1)
        return
      }
      const { any, fields, given, optionalLegacy } = otherProblems(input)
      if (any) {
        showProblems()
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
      const complete: TicketInput = {
        ...payload,
        title: input.title.trim(),
        description: input.description.trim(),
        affectedRegionIds: input.allRegions ? [] : input.affectedRegionIds,
        affectedDepartmentIds: input.allDepartments ? [] : input.affectedDepartmentIds,
        tagIds: input.tagIds.filter((id) => options.tags.some((tag) => tag.id === id)),
      }
      if (onSaveChanges) {
        const edit = ownChanges(base, complete)
        if (edit) await onSaveChanges(edit)
        else onCancel()
      } else await onSave?.(complete, files)
    },
    () => {
      otherProblems(getValues())
      showProblems()
    },
  )
  const questions = shownForm?.fields ?? []
  const categoryField = register('categoryId', {
    valueAsNumber: true,
    validate: (value) =>
      options.categories.some((item) => item.id === value) ||
      'Choose a category.',
  })
  const form = (
    <form
      ref={formRef}
      onSubmit={submit}
      onFocus={(event) =>
        onEditingField?.(event.target.closest<HTMLElement>('[data-edit-field]')?.dataset.editField ?? null)
      }
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onEditingField?.(null)
      }}
      className="ticket-form min-w-0 overflow-hidden rounded-xl border border-border bg-card text-card-foreground"
      noValidate
    >
      {editing && locked && <UnsavedTicketText base={base} mine={getValues()} onClose={onCancel} />}
      <fieldset disabled={isSubmitting || locked} className="m-0 min-w-0 border-0 p-0">
        <FormSection id="ticket-section-problem" title={editing ? 'Request' : 'Describe the problem'}>
          <div className="grid gap-1.5" data-edit-field="title">
            <FieldLabel htmlFor="ticket-title" required>
              Title
            </FieldLabel>
            <Input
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
              placeholder="e.g. VPN disconnects when I join a call"
              aria-invalid={!!errors.title}
              aria-describedby={errors.title ? 'title-error' : undefined}
            />
            {errors.title && (
              <p id="title-error" className="field-error m-0">
                {errors.title.message}
              </p>
            )}
            {editNote('title', 'Title')}
          </div>
          <div className="grid gap-1.5" data-edit-field="description">
            <FieldLabel htmlFor="ticket-description" required>
              Description
            </FieldLabel>
            <div className="min-w-0 overflow-hidden rounded-md border border-input bg-surface-2 transition-colors focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30 has-[textarea[aria-invalid=true]]:border-danger">
              <textarea
                id="ticket-description"
                aria-required="true"
                {...register('description', {
                  validate: (value) => descriptionProblem(value) ?? true,
                })}
                rows={4}
                maxLength={DESCRIPTION_MAX}
                placeholder="What happened, when did it start, and what have you tried?"
                aria-invalid={!!errors.description}
                aria-describedby={
                  [
                    errors.description && 'description-error',
                    descriptionCount(values.description ?? '') && 'description-count',
                  ]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                className="m-0 block min-h-[104px] w-full resize-y rounded-none border-0 bg-transparent px-3 pt-3 pb-2 text-body text-foreground shadow-none outline-none placeholder:text-placeholder focus:border-0 focus:shadow-none focus:outline-none focus-visible:outline-none"
              />
              {allowAiAssistance && (
                <div
                  className="flex min-w-0 items-center border-t border-border px-2 py-1.5 empty:hidden"
                  role="toolbar"
                  aria-label="Writing tools"
                >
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
                </div>
              )}
            </div>
            {descriptionCount(values.description ?? '') && (
              <p id="description-count" className="m-0 text-caption text-muted-foreground">
                {descriptionCount(values.description ?? '')}
              </p>
            )}
            {errors.description && (
              <p id="description-error" className="field-error m-0">
                {errors.description.message}
              </p>
            )}
            {editNote('description', 'Description')}
          </div>
        </FormSection>
        <FormSection id="ticket-section-category" title="Category">
          <div className="grid gap-1.5" data-edit-field="category">
            <FieldLabel htmlFor="ticket-category" required>
              What kind of request is it?
            </FieldLabel>
            <NativeSelect
              id="ticket-category"
              wrapperClassName="w-80 max-w-full"
              aria-required="true"
              aria-describedby={
                [
                  category?.hint ? 'category-hint' : '',
                  approvalFirst ? 'category-approval' : '',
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
            </NativeSelect>
            {category?.hint && (
              <p
                id="category-hint"
                className="m-0 flex items-start gap-2 rounded-md bg-surface-2 px-3 py-2.5 text-small text-muted-foreground"
              >
                <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{category.hint}</span>
              </p>
            )}
            {approvalFirst && (
              <div id="category-approval">
                <Notice>This category needs approval before support starts.</Notice>
              </div>
            )}
            {errors.categoryId && (
              <p id="category-error" className="field-error m-0">
                {errors.categoryId.message}
              </p>
            )}
            {editing && !!category && values.categoryId !== base.categoryId && (
              <p className="m-0 text-caption text-subtle-foreground">
                If another team handles this category, the request moves to that team when you save.
              </p>
            )}
            {editNote('category', 'Category')}
            {!editing && (
              <p className="m-0 text-caption text-subtle-foreground">
                Support sets the priority after reviewing your request.
              </p>
            )}
          </div>
          {canSetPriority && (
            <div className="grid gap-1.5">
              <FieldLabel htmlFor="ticket-priority">Priority</FieldLabel>
              <NativeSelect
                id="ticket-priority"
                wrapperClassName="w-80 max-w-full"
                {...register('priority')}
              >
                {ticketPriorities.map((priority: TicketPriority) => (
                  <option key={priority} value={priority}>
                    {priority[0] + priority.slice(1).toLowerCase()}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          {questions.length > 0 && (
            <fieldset className="m-0 grid min-w-0 gap-3.5 rounded-none border-0 border-l-2 border-solid border-primary bg-transparent py-0 pr-0 pl-3.5 [&_.category-question]:w-80 [&_.category-question]:max-w-full [&_.field]:mt-0">
              <legend className="sr-only">About this {category?.name ?? 'request'}</legend>
              {formChanged && (
                <p className="notice warning m-0" role="status">
                  The questions for this category were updated. Check your
                  answers before submitting.
                </p>
              )}
              {editing && !existingForm && values.categoryId === initial?.categoryId && (
                <p className="m-0 text-small text-muted-foreground">
                  This ticket was created before these questions existed.
                  Answering them is optional.
                </p>
              )}
              <CategoryQuestions
                fields={questions}
                answers={answers}
                problems={problems}
                onChange={setAnswer}
                renderNote={(field) => editNote(`answer:${field.key}`, field.label)}
              />
            </fieldset>
          )}
        </FormSection>
        <FormSection
          id="ticket-section-scope"
          title="Who is affected"
          description="Pick every location and department that has the problem."
        >
          {scopeChips(
            'allRegions',
            'affectedRegionIds',
            'Regions',
            'All regions',
            options.regions,
            'No individual regions are available. Choose all regions only if that describes the impact.',
          )}
          {scopeChips(
            'allDepartments',
            'affectedDepartmentIds',
            'Departments',
            'All departments',
            options.departments,
            'No individual departments are available. Choose all departments only if that describes the impact.',
          )}
        </FormSection>
        {(options.tags.length > 0 || allowAttachments) && (
          <FormSection id="ticket-section-extras" title="Extras">
            {options.tags.length > 0 && (
              <div className="grid gap-2" data-edit-field="tags">
                <FieldLabel id="ticket-tags-label" optional>
                  Tags
                </FieldLabel>
                <details
                  className="optional-fields m-0"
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
                  <summary
                    aria-describedby="ticket-tags-label"
                    className="inline-flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-full border border-dashed border-input px-3 py-1.5 text-small font-normal text-muted-foreground transition-colors hover:border-primary hover:text-foreground [&::-webkit-details-marker]:hidden"
                  >
                    <Plus className="size-3" aria-hidden="true" />
                    Add tag
                  </summary>
                  <fieldset className="m-0 mt-3 min-w-0 border-0 p-0">
                    <legend className="sr-only">Tags</legend>
                    <p className="m-0 mb-2 text-caption text-muted-foreground">
                      Tags are optional labels that help describe and organize the
                      request. They do not determine who can access or work the
                      ticket.
                    </p>
                    {tagChoices}
                  </fieldset>
                </details>
                {chosenTags.length > 0 && (
                  <ul
                    aria-label="Selected tags"
                    className="m-0 flex list-none flex-wrap gap-2 p-0"
                  >
                    {chosenTags.map((tag) => (
                      <li
                        key={tag.id}
                        className={cn(chipShape, chipSelected, 'pr-1 pl-3')}
                      >
                        <span className="[overflow-wrap:anywhere]">{tag.name}</span>
                        <button
                          type="button"
                          aria-label={`Remove tag ${tag.name}`}
                          onClick={() => removeTag(tag.id)}
                          className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        >
                          <X className="size-3" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {editNote('tags', 'Tags')}
              </div>
            )}
            {allowAttachments && (
              <TicketAttachmentPicker
                files={files}
                onChange={setFiles}
                disabled={isSubmitting || locked}
              />
            )}
          </FormSection>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-surface-2 px-6 py-3.5 max-sm:px-4">
          <p className="m-0 min-w-0 flex-1 basis-40 text-caption text-subtle-foreground">
            Fields marked * are required.
          </p>
          <div className="ml-auto flex gap-2">
            <Button variant="secondary" type="button" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || options.categories.length === 0}>
              {isSubmitting ? 'Saving...' : submitLabel}
            </Button>
          </div>
        </div>
      </fieldset>
    </form>
  )
  if (!suggestArticles) return form
  return (
    <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,740px)_minmax(240px,1fr)]">
      {form}
      <HelpSuggestions text={`${values.title ?? ''} ${values.description ?? ''}`} />
    </div>
  )
}
