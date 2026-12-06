import { toast } from 'sonner'
import { useEffect, useState } from 'react'
import { AttachmentPicker } from './Attachments'
import { TicketDraftAssistance } from './TicketDraftAssistance'
import { VoiceDictation } from './VoiceDictation'
import { HelpSuggestions } from './HelpSuggestions'
import { useForm, useWatch } from 'react-hook-form'
import type {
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
  priority: 'MEDIUM',
  tagIds: [],
  allRegions: false,
  allDepartments: false,
  affectedRegionIds: [],
  affectedDepartmentIds: [],
}
export function TicketForm({
  options: activeOptions,
  existingReferences,
  initial,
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
  const [files, setFiles] = useState<File[]>([])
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
  } = useForm<TicketInput>({ defaultValues: initial ?? blank })
  useEffect(() => {
    if (!onDraftChange) return
    return subscribe({
      formState: { values: true },
      callback: ({ values }) => onDraftChange(values),
    })
  }, [subscribe, onDraftChange])
  const values = useWatch({ control })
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
    await onSave(
      {
        ...input,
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
  return (
    <form onSubmit={submit} className="ticket-form" noValidate>
      <fieldset disabled={isSubmitting || locked}>
        <div className="form-section">
          <h2>What can we help with?</h2>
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
              rows={4}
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
          {suggestArticles && (
            <HelpSuggestions
              text={`${values.title ?? ''} ${values.description ?? ''}`}
            />
          )}
          {allowAiAssistance && (
            <div className="ticket-ai-tools">
            <VoiceDictation
              disabled={isSubmitting || locked}
              onTranscript={(text) => {
                const current = getValues('description')
                setValue('description', current ? `${current.trim()}\n${text}` : text, { shouldDirty: true, shouldValidate: true })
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
              }}
            />
            </div>
          )}
          <div className="form-columns">
            <div>
              <label className="field" htmlFor="ticket-category">
                Category *
                <select
                  id="ticket-category"
                  aria-required="true"
                  aria-describedby={
                    errors.categoryId ? 'category-error' : undefined
                  }
                  {...register('categoryId', {
                    valueAsNumber: true,
                    validate: (value) =>
                      options.categories.some((item) => item.id === value) ||
                      'Choose a category.',
                  })}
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
              {errors.categoryId && (
                <p id="category-error" className="field-error">
                  {errors.categoryId.message}
                </p>
              )}
            </div>
            <label className="field" htmlFor="ticket-priority">
              Priority
              <select
                aria-describedby="priority-guidance"
                id="ticket-priority"
                {...register('priority')}
              >
                {ticketPriorities.map((priority: TicketPriority) => (
                  <option key={priority} value={priority}>
                    {priority[0] + priority.slice(1).toLowerCase()}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p id="priority-guidance" className="small muted">
            Choose the urgency and impact of the issue from your perspective.
            Most requests should remain Medium.
          </p>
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
