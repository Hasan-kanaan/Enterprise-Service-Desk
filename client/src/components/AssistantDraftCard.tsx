import { useCallback, useId, useMemo, useState, type ReactNode } from 'react'
import { CircleCheck, LoaderCircle } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Notice } from './patterns/Notice'
import { CategoryQuestions } from './CategoryQuestions'
import { answerProblems, cleanAnswers, fittingAnswers } from './category-answers'
import { useResource } from '@/hooks/useResource'
import { useAppDispatch } from '@/hooks/storeHooks'
import { OWN_REQUESTS_CHANGED } from '@/lib/own-requests'
import { isRecordId } from '@/lib/record-id'
import { DESCRIPTION_MAX, descriptionCount, descriptionProblem } from '@/lib/ticket-description'
import { getApiErrorMessage } from '@/services/api'
import { getTicketOptions } from '@/services/tickets.service'
import { confirmAssistantDraft, discardAssistantDraft } from '@/services/assistant.service'
import { refreshAssistantConversation } from '@/store/assistantSlice'
import type { AssistantRequestDraft } from '@/types/assistant'
import type { FormAnswerValue, FormAnswers, NamedOption } from '@/types/tickets'

function CreatedCard({ ticketId, title, titleId, onNavigate }: { ticketId: number; title: string; titleId: string; onNavigate: () => void }) {
  return (
    <section aria-labelledby={titleId} className="grid gap-2.5 rounded-lg border border-success/40 bg-success-soft p-3.5">
      <h3 id={titleId} className="m-0 flex items-center gap-2 text-label">
        <CircleCheck className="size-4 shrink-0 text-success" aria-hidden="true" />
        Request #{ticketId} created
      </h3>
      <p className="m-0 text-small [overflow-wrap:anywhere]">{title}</p>
      <Button asChild variant="secondary" size="sm" className="justify-self-start">
        <Link to={`/tickets/${ticketId}`} onClick={onNavigate}>Open request #{ticketId}</Link>
      </Button>
    </section>
  )
}

function ScopePicker({
  name,
  allLabel,
  all,
  ids,
  items,
  onAll,
  onIds,
  missing,
}: {
  name: string
  allLabel: string
  all: boolean
  ids: number[]
  items: NamedOption[]
  onAll: (value: boolean) => void
  onIds: (value: number[]) => void
  missing: string
}) {
  const errorId = useId()
  const empty = !all && ids.length === 0
  const [open, setOpen] = useState(empty)
  const chosen = all ? allLabel : ids.map((id) => items.find((item) => item.id === id)?.name ?? 'Name unavailable').join(', ')
  if (!open)
    return (
      <SummaryRow label={name} action={<Button type="button" variant="link" aria-label={`Change ${name.toLowerCase()}`} onClick={() => setOpen(true)}>Change</Button>}>
        {chosen}
      </SummaryRow>
    )
  const choice = 'flex min-h-9 cursor-pointer items-center gap-2.5 text-small max-sm:min-h-10'
  const box = 'size-4 shrink-0 accent-primary'
  return (
    <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0" aria-describedby={empty ? errorId : undefined}>
      <legend className="mb-1 p-0 text-label">{name}</legend>
      <label className={choice}>
        <input type="checkbox" className={box} checked={all} onChange={(event) => onAll(event.target.checked)} />
        {allLabel}
      </label>
      {!all &&
        (items.length ? (
          <div className="grid max-h-48 grid-cols-2 gap-x-3 overflow-y-auto">
            {items.map((item) => (
              <label key={item.id} className={choice}>
                <input
                  type="checkbox"
                  className={box}
                  checked={ids.includes(item.id)}
                  onChange={(event) => onIds(event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{item.name}</span>
              </label>
            ))}
          </div>
        ) : (
          <p className="m-0 text-small text-muted-foreground">None to choose from. Choose {allLabel.toLowerCase()} if that fits.</p>
        ))}
      {empty && <p id={errorId} className="m-0 text-caption text-danger">{missing}</p>}
    </fieldset>
  )
}

function SummaryRow({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-baseline gap-3 text-small">
      <span className="text-muted-foreground">{label}</span>
      <span className="[overflow-wrap:anywhere]">{children}</span>
      {action}
    </div>
  )
}

export function AssistantDraftCard({ draft, onNavigate }: { draft: AssistantRequestDraft; onNavigate: () => void }) {
  const dispatch = useAppDispatch()
  const titleId = useId()
  const fieldPrefix = useId()
  const payload = draft.payload
  const proposed = draft.status === 'PROPOSED'
  const options = useResource(
    useCallback(
      (signal: AbortSignal) => (proposed ? getTicketOptions(signal) : Promise.resolve(null)),
      [proposed],
    ),
  )
  const [categoryId, setCategoryId] = useState(payload.categoryId)
  const [choosingCategory, setChoosingCategory] = useState(false)
  const category = options.data?.categories.find((item) => item.id === categoryId)
  const fields = useMemo(() => category?.form?.fields ?? [], [category])
  const [title, setTitle] = useState(payload.title)
  const [description, setDescription] = useState(payload.description)
  const [givenAnswers, setGivenAnswers] = useState<FormAnswers>(payload.formAnswers)
  const [allRegions, setAllRegions] = useState(payload.pickRegions ? false : payload.allRegions)
  const [regionIds, setRegionIds] = useState(payload.pickRegions ? [] : payload.affectedRegionIds)
  const [allDepartments, setAllDepartments] = useState(payload.pickDepartments ? false : payload.allDepartments)
  const [departmentIds, setDepartmentIds] = useState(payload.pickDepartments ? [] : payload.affectedDepartmentIds)
  const [busy, setBusy] = useState<'confirm' | 'discard' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [createdId, setCreatedId] = useState<number | null>(null)
  const answers = useMemo(() => fittingAnswers(fields, givenAnswers), [fields, givenAnswers])
  const problems = answerProblems(fields, answers)
  const setAnswer = (key: string, value: FormAnswerValue | undefined) => {
    const next = { ...givenAnswers }
    if (value === undefined) delete next[key]
    else next[key] = value
    setGivenAnswers(next)
  }
  const formChanged = !!category && categoryId === payload.categoryId && (category.form?.versionId ?? null) !== payload.formVersionId

  const finalId = createdId ?? draft.ticketId
  if (finalId !== null && isRecordId(finalId))
    return <CreatedCard ticketId={finalId} title={createdId !== null ? title : payload.title} titleId={titleId} onNavigate={onNavigate} />
  if (draft.status !== 'PROPOSED')
    return (
      <section aria-labelledby={titleId} className="grid gap-0.5 rounded-lg border border-border bg-surface-2 p-3.5">
        <h3 id={titleId} className="m-0 text-label">{draft.status === 'DISCARDED' ? 'Draft discarded' : 'Request created'}</h3>
        <p className="m-0 text-small text-muted-foreground [overflow-wrap:anywhere]">{payload.title}</p>
      </section>
    )

  const titleMissing = !title.trim()
  const descriptionError = descriptionProblem(description)
  const descriptionCounter = descriptionCount(description)
  const regionsMissing = !allRegions && regionIds.length === 0
  const departmentsMissing = !allDepartments && departmentIds.length === 0
  const ready =
    !busy &&
    !options.loading &&
    !titleMissing &&
    !descriptionError &&
    !regionsMissing &&
    !departmentsMissing &&
    Object.keys(problems).length === 0

  const confirm = async () => {
    if (!ready) return
    setBusy('confirm')
    setError(null)
    try {
      const result = await confirmAssistantDraft(draft.id, {
        title: title.trim(),
        description: description.trim(),
        categoryId,
        formVersionId: category ? (category.form?.versionId ?? null) : payload.formVersionId,
        formAnswers: fields.length ? cleanAnswers(fields, answers) : category ? {} : payload.formAnswers,
        allRegions,
        affectedRegionIds: allRegions ? [] : regionIds,
        allDepartments,
        affectedDepartmentIds: allDepartments ? [] : departmentIds,
      })
      setCreatedId(result.ticketId)
      window.dispatchEvent(new Event(OWN_REQUESTS_CHANGED))
      void dispatch(refreshAssistantConversation())
    } catch (caught) {
      setError(getApiErrorMessage(caught, 'Could not create the request. Try again.'))
    } finally {
      setBusy(null)
    }
  }
  const discard = async () => {
    setBusy('discard')
    setError(null)
    try {
      await discardAssistantDraft(draft.id)
      await dispatch(refreshAssistantConversation())
    } catch (caught) {
      setError(getApiErrorMessage(caught, 'Could not discard the draft. Try again.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section aria-labelledby={titleId} className="grid gap-4 rounded-lg border border-primary/50 bg-card p-3.5">
      <div className="grid gap-0.5">
        <h3 id={titleId} className="m-0 text-label">New request</h3>
        <p className="m-0 text-caption text-muted-foreground">Nothing is sent until you create it.</p>
      </div>
      <label className="grid gap-1.5 text-label" htmlFor={`${fieldPrefix}-title`}>
        Title
        <Input
          id={`${fieldPrefix}-title`}
          value={title}
          maxLength={200}
          aria-invalid={titleMissing}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <label className="grid gap-1.5 text-label" htmlFor={`${fieldPrefix}-description`}>
        Description
        <textarea
          id={`${fieldPrefix}-description`}
          value={description}
          maxLength={DESCRIPTION_MAX}
          rows={4}
          aria-invalid={!!descriptionError}
          aria-describedby={
            [descriptionError && `${fieldPrefix}-description-error`, descriptionCounter && `${fieldPrefix}-description-count`]
              .filter(Boolean)
              .join(' ') || undefined
          }
          onChange={(event) => setDescription(event.target.value)}
          className="min-h-24 w-full resize-y rounded-md border border-input bg-surface-2 px-3 py-2 text-body font-normal text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 aria-invalid:border-danger"
        />
      </label>
      {descriptionCounter && (
        <p id={`${fieldPrefix}-description-count`} className="m-0 text-caption text-muted-foreground">
          {descriptionCounter}
        </p>
      )}
      {descriptionError && (
        <p id={`${fieldPrefix}-description-error`} className="m-0 -mt-2 text-caption text-danger">
          {descriptionError}
        </p>
      )}
      {choosingCategory && options.data ? (
        <label className="grid gap-1.5 text-label" htmlFor={`${fieldPrefix}-category`}>
          Category
          <NativeSelect
            id={`${fieldPrefix}-category`}
            autoFocus
            value={category ? categoryId : ''}
            aria-describedby={`${fieldPrefix}-category-help`}
            onChange={(event) => setCategoryId(Number(event.target.value))}
          >
            {!category && <NativeSelectOption value="" disabled>Choose a category</NativeSelectOption>}
            {options.data.categories.map((item) => (
              <NativeSelectOption key={item.id} value={item.id}>{item.name}</NativeSelectOption>
            ))}
          </NativeSelect>
          <span id={`${fieldPrefix}-category-help`} className="text-caption font-normal text-muted-foreground">Another category can ask other questions.</span>
        </label>
      ) : (
        <SummaryRow
          label="Category"
          action={
            options.data && (
              <Button type="button" variant="link" aria-label="Change category" onClick={() => setChoosingCategory(true)}>Change</Button>
            )
          }
        >
          {category?.name ?? payload.categoryName}
        </SummaryRow>
      )}
      {formChanged && (
        <Notice tone="warning">This category’s questions changed after the draft was prepared. Check the answers below.</Notice>
      )}
      {fields.length > 0 && (
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className="mb-2 p-0 text-label">Questions</legend>
          <CategoryQuestions fields={fields} answers={answers} problems={problems} onChange={setAnswer} idPrefix={`${fieldPrefix}-question`} />
        </fieldset>
      )}
      <div className="grid gap-3 border-t border-border pt-3.5">
        {options.loading && !options.data && <p className="m-0 text-small text-muted-foreground" role="status">Loading the choices…</p>}
        {!!options.error && (
          <Notice tone="danger" role="alert" action={<Button type="button" variant="link" onClick={options.reload}>Try again</Button>}>
            {getApiErrorMessage(options.error, 'Could not load the request options.')}
          </Notice>
        )}
        {options.data && (
          <>
            <ScopePicker
              name="Regions"
              allLabel="All regions"
              all={allRegions}
              ids={regionIds}
              items={options.data.regions}
              onAll={setAllRegions}
              onIds={setRegionIds}
              missing={payload.pickRegions ? 'You have no home region, so choose the affected regions here.' : 'Choose the affected regions.'}
            />
            <ScopePicker
              name="Departments"
              allLabel="All departments"
              all={allDepartments}
              ids={departmentIds}
              items={options.data.departments}
              onAll={setAllDepartments}
              onIds={setDepartmentIds}
              missing={payload.pickDepartments ? 'You have no home department, so choose the affected departments here.' : 'Choose the affected departments.'}
            />
          </>
        )}
      </div>
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" disabled={!!busy} onClick={() => void discard()}>
          {busy === 'discard' ? 'Discarding…' : 'Discard'}
        </Button>
        <Button type="button" disabled={!ready} onClick={() => void confirm()}>
          {busy === 'confirm' && <LoaderCircle className="animate-spin" aria-hidden="true" />}
          {busy === 'confirm' ? 'Creating…' : 'Create request'}
        </Button>
      </div>
    </section>
  )
}
