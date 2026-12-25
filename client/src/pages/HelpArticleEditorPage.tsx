import { useCallback, useEffect, useRef, useState } from 'react'
import { Bold, Heading, Link2, List, ListOrdered, Table2, type LucideIcon } from 'lucide-react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { ActionMenu, ActionMenuItem } from '@/components/ActionMenu'
import { ArticleBody } from '@/components/ArticleBody'
import { ChooseWriterDialog, NotUsefulDialog } from '@/components/ArticleRequestDialogs'
import { ArticleTicketPanel, type ArticleSource } from '@/components/ArticleTicketPanel'
import { BackLink } from '@/components/patterns/BackLink'
import { Notice } from '@/components/patterns/Notice'
import { OptionalTag } from '@/components/patterns/OptionalTag'
import { PageHeader } from '@/components/patterns/PageHeader'
import { SegmentedControl } from '@/components/patterns/SegmentedControl'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatArticle, type FormatKind } from '@/lib/article-format'
import { articleTemplate } from '@/lib/ticket-article'
import { useSendForReview } from '@/hooks/useSendForReview'
import { cn } from '@/lib/utils'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import { getTicket, getTicketHistory, getTicketOptions } from '@/services/tickets.service'
import { getTicketArticle, improveArticle, type TicketArticleState } from '@/services/articleRequests.service'
import {
  createHelpArticle,
  getHelpArticle,
  isManaged,
  updateHelpArticle,
  type HelpArticleInput,
  type ManagedHelpArticle,
} from '@/services/help.service'

const BODY_MAX = 50000
const FORMATS: [FormatKind, string, LucideIcon][] = [
  ['heading', 'Heading', Heading],
  ['bold', 'Bold', Bold],
  ['bullets', 'Bulleted list', List],
  ['numbers', 'Numbered steps', ListOrdered],
  ['link', 'Link', Link2],
  ['table', 'Table', Table2],
]

type Draft = HelpArticleInput & { expectedVersionId?: number }
type Improving = { id: number; title: string; versionId: number }
type Loaded = { draft: Draft; articleId: number | null; source?: ArticleSource; live?: boolean; state?: TicketArticleState }

const draftOf = (article: ManagedHelpArticle): Draft => ({
  title: article.current.title,
  body: article.current.body,
  categoryId: article.categoryId,
  expectedVersionId: article.current.id,
})

async function managedArticle(id: number, signal?: AbortSignal) {
  const article = await getHelpArticle(id, signal)
  if (!isManaged(article)) throw new Error('Only support staff can edit articles')
  return article
}

async function loadFromTicket(ticketId: number, signal: AbortSignal): Promise<Loaded> {
  const [state, ticket, history] = await Promise.all([
    getTicketArticle(ticketId, signal),
    getTicket(ticketId, signal),
    getTicketHistory(ticketId, signal),
  ])
  const summary = history.cycles.find((cycle) => cycle.resolutionSummary)?.resolutionSummary ?? ''
  const { request } = state
  const source = { id: ticketId, title: ticket.title, description: ticket.description, status: ticket.status, summary, request: request?.mine ? request : null }
  if (request?.mine && request.article) {
    const article = await managedArticle(request.article.id, signal)
    return { state, source, articleId: article.id, live: article.live, draft: draftOf(article) }
  }
  return {
    state,
    source,
    articleId: null,
    draft: { title: ticket.title.slice(0, 200), body: articleTemplate(summary), categoryId: ticket.categoryId },
  }
}

export function HelpArticleEditorPage() {
  const params = useParams()
  const [search] = useSearchParams()
  const id = params.articleId ? Number(params.articleId) : null
  const ticketId = params.ticketId ? Number(params.ticketId) : null
  const title = search.get('title')?.slice(0, 200) ?? ''
  const loader = useCallback(
    async (signal: AbortSignal): Promise<Loaded> => {
      if (ticketId) return loadFromTicket(ticketId, signal)
      if (id) {
        const article = await managedArticle(id, signal)
        return { articleId: id, draft: draftOf(article) }
      }
      return { articleId: null, draft: { title, body: '', categoryId: null } }
    },
    [id, ticketId, title],
  )
  const initial = useResource(loader)
  const [round, setRound] = useState(0)
  const options = useResource(getTicketOptions)
  const startOver = async () => {
    await initial.refresh()
    setRound((value) => value + 1)
  }
  const [kept, setKept] = useState<{ loader: typeof loader; data: Loaded } | null>(null)
  if (initial.data && initial.data !== kept?.data) setKept({ loader, data: initial.data })
  const data = initial.data ?? (kept?.loader === loader ? kept.data : undefined)
  const state = data?.state
  const mayWrite = !state || state.canWrite || !!state.request?.mine
  const finished = state?.article ?? (state?.request && ['IN_REVIEW', 'PUBLISHED'].includes(state.request.stage) ? state.request.article : null)
  if (finished && !mayWrite) return <Navigate to={`/help/${finished.id}`} replace />
  return (
    <div className={cn('help-article mx-auto grid w-full gap-6', ticketId ? 'max-w-[1200px]' : 'max-w-[860px]')}>
      <BackLink to={ticketId ? `/work/tickets/${ticketId}` : id ? `/help/${id}` : '/help'}>
        {ticketId ? `Back to ticket #${ticketId}` : id ? 'Back to article' : 'Help center'}
      </BackLink>
      <PageHeader
        title={ticketId ? `Article from ticket #${ticketId}` : id ? 'Edit article' : 'New article'}
        description="Write the fix step by step so employees can follow it."
      />
      {initial.loading && !data ? (
        <LoadingState label="Loading..." />
      ) : initial.error && !data ? (
        <ErrorState error={initial.error} onRetry={initial.reload} resourceName={ticketId ? 'ticket' : 'article'} />
      ) : data && mayWrite ? (
        <Editor
          key={ticketId ? `ticket-${ticketId}-${round}` : (data.draft.expectedVersionId ?? 'new')}
          loaded={data}
          categories={options.data?.categories ?? []}
          onConflict={() => void startOver()}
          onSaved={() => void initial.refresh()}
        />
      ) : (
        state?.request && (
          <Notice
            title={state.request.stage === 'NEEDS_PERSON' ? 'This article needs another person' : `${state.request.writer?.displayName ?? 'Someone'} is writing this article`}
            action={
              state.request.article && (
                <Button asChild variant="secondary" size="sm"><Link to={`/help/${state.request.article.id}`}>Open the draft</Link></Button>
              )
            }
          >
            {state.request.stage === 'NEEDS_PERSON' ? 'A manager of the ticket’s teams chooses who writes it.' : 'A ticket has one article at most.'}
          </Notice>
        )
      )}
    </div>
  )
}

function Editor({
  loaded,
  categories,
  onConflict,
  onSaved,
}: {
  loaded: Loaded
  categories: { id: number; name: string }[]
  onConflict: () => void
  onSaved: () => void
}) {
  const navigate = useNavigate()
  const { source } = loaded
  const [id, setId] = useState(loaded.articleId)
  const [draft, setDraft] = useState(loaded.draft)
  const [saved, setSaved] = useState(loaded.draft)
  const [improving, setImproving] = useState<Improving | null>(null)
  const [own, setOwn] = useState<Draft | null>(null)
  const [live, setLive] = useState(!!loaded.live)
  const [mode, setMode] = useState<'write' | 'preview'>('write')
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [open, setOpen] = useState<'pass-on' | 'not-useful' | null>(null)
  const [sendForReview, contactDialog] = useSendForReview()
  const valid = draft.title.trim().length >= 3 && draft.body.trim().length > 0
  const changed = draft.title !== saved.title || draft.body !== saved.body || draft.categoryId !== saved.categoryId
  const unsaved = changed || !!improving
  useEffect(() => {
    if (!source || !unsaved) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [source, unsaved])
  const store = () => {
    const input = { title: draft.title, body: draft.body, categoryId: draft.categoryId }
    if (improving) return improveArticle({ ...input, ticketId: source!.id, articleId: improving.id, expectedVersionId: improving.versionId })
    if (id) return updateHelpArticle(id, input, draft.expectedVersionId!)
    return createHelpArticle({ ...input, sourceTicketId: source?.id ?? null })
  }
  const attempt = async (action: () => Promise<void>, failure: string) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
    } catch (error) {
      if (getApiStatus(error) === 409) setConflict(true)
      toast.error(getApiErrorMessage(error, failure))
    } finally {
      setBusy(false)
    }
  }
  const saveDraft = async () => {
    if (id && !unsaved) return id
    const result = await store()
    const next = draftOf(result)
    setId(result.id)
    setDraft(next)
    setSaved(next)
    setLive(result.live)
    setImproving(null)
    onSaved()
    return result.id
  }
  const save = (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid) return
    void attempt(async () => {
      if (source) {
        await saveDraft()
        toast.success('Draft saved')
        return
      }
      const result = await store()
      toast.success(id ? 'Saved as a new version' : 'Draft created')
      navigate(`/help/${result.id}`)
    }, 'Could not save the article')
  }
  const send = () =>
    void attempt(async () => {
      const articleId = await saveDraft()
      if (!(await sendForReview(articleId))) return
      toast.success('Sent for review')
      navigate(`/help/${articleId}`)
    }, 'Could not send the article')
  const improve = (suggestion: { id: number }) =>
    void attempt(async () => {
      const article = await managedArticle(suggestion.id)
      if (article.status !== 'PUBLISHED') {
        toast.error('Someone is already changing this article. Wait until it’s published, or write a new one.')
        return
      }
      if (!improving) setOwn(draft)
      setImproving({ id: article.id, title: article.current.title, versionId: article.current.id })
      setDraft(draftOf(article))
      setMode('write')
    }, 'Could not open that article')
  const backToOwn = () => {
    setDraft(own!)
    setOwn(null)
    setImproving(null)
  }
  const request = source?.request ?? null
  const articleField = useRef<HTMLTextAreaElement>(null)
  const format = (kind: FormatKind) => {
    const field = articleField.current
    if (!field) return
    const next = formatArticle(field.value, field.selectionStart, field.selectionEnd, kind)
    if (next.text.length > BODY_MAX) return
    setDraft((current) => ({ ...current, body: next.text }))
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(next.start, next.end)
    })
  }
  const form = (
    <form className="help-editor min-w-0 overflow-hidden rounded-xl border border-border bg-card" onSubmit={save}>
      <div className="grid gap-5 p-6 max-sm:p-4">
        {request?.reviewNote && <Notice tone="warning" role="status" title="Changes requested">{request.reviewNote}</Notice>}
        {source && (improving || live) && (
          <Notice
            tone="info"
            role="status"
            title={improving ? `You’re improving “${improving.title}”` : 'You’re improving a published article'}
            action={improving && own && <Button type="button" variant="secondary" size="sm" className="max-sm:min-h-11" disabled={busy} onClick={backToOwn}>Write a new one instead</Button>}
          >
            Employees see the change after a manager publishes it.
          </Notice>
        )}
        {source && (
          <Notice tone="warning">Remove names, contact details and anything about one person before you send it for review.</Notice>
        )}
        {conflict && (
          <Notice
            tone="warning"
            role="alert"
            title="Someone else saved a newer version"
            action={<Button variant="secondary" size="sm" type="button" onClick={onConflict}>Load the latest</Button>}
          >
            Copy your changes first, then load it.
          </Notice>
        )}
        <label className="grid gap-1.5 text-label">
          Title
          <Input
            aria-label="Article title"
            value={draft.title}
            maxLength={200}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          />
        </label>
        <label className="field max-w-80">
          <span>Category<OptionalTag /></span>
          <select
            aria-label="Article category"
            value={draft.categoryId ?? ''}
            onChange={(event) => setDraft({ ...draft, categoryId: Number(event.target.value) || null })}
          >
            <option value="">No category</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </label>
        <div className="grid gap-1.5">
          <span className="text-label">Article</span>
          <div className="overflow-hidden rounded-lg border border-input bg-surface-2 focus-within:border-ring">
            <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-2 py-1.5">
              <div role="toolbar" aria-label="Formatting" className="flex flex-wrap">
                {mode === 'write' &&
                  FORMATS.map(([kind, label, Icon]) => (
                    <Button key={kind} type="button" variant="ghost" size="icon-touch" aria-label={label} title={label} onClick={() => format(kind)}>
                      <Icon aria-hidden="true" />
                    </Button>
                  ))}
              </div>
              <SegmentedControl label="Article view" value={mode} options={[['write', 'Write'], ['preview', 'Preview']] as const} onChange={setMode} />
            </div>
            <textarea
              ref={articleField}
              hidden={mode === 'preview'}
              aria-label="Article text"
              className="block min-h-80 w-full resize-y border-0 bg-transparent px-4 py-3 text-body leading-relaxed text-foreground outline-none placeholder:text-placeholder"
              value={draft.body}
              maxLength={BODY_MAX}
              onChange={(event) => setDraft({ ...draft, body: event.target.value })}
              placeholder="Explain the fix step by step."
            />
            {mode === 'preview' && (
              <div className="min-h-80 px-4 py-3">
                {draft.body.trim() ? <ArticleBody text={draft.body} /> : <p className="m-0 text-small text-muted-foreground">Nothing to preview yet.</p>}
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface-2 px-6 py-4 max-sm:px-4">
        {source ? (
          <>
            {request && (
              <span className="mr-auto">
                <ActionMenu label="More actions" heading={draft.title}>
                  <ActionMenuItem disabled={busy} onClick={() => setOpen('pass-on')}>Pass it on</ActionMenuItem>
                  <ActionMenuItem disabled={busy} onClick={() => setOpen('not-useful')}>Not useful</ActionMenuItem>
                </ActionMenu>
              </span>
            )}
            <Button type="submit" variant="secondary" className="max-sm:min-h-11 max-sm:flex-1" disabled={!valid || busy || (!!id && !unsaved)}>Save draft</Button>
            <Button type="button" className="max-sm:min-h-11 max-sm:flex-1" disabled={!valid || busy} onClick={send}>Send for review</Button>
          </>
        ) : (
          <>
            <Button asChild variant="secondary"><Link to={id ? `/help/${id}` : '/help'}>Cancel</Link></Button>
            <Button type="submit" disabled={!valid || busy}>{busy ? 'Saving…' : id ? 'Save new version' : 'Create draft'}</Button>
          </>
        )}
      </div>
    </form>
  )
  if (!source) return form
  return (
    <div className="grid items-start gap-6 max-sm:gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      {form}
      <ArticleTicketPanel source={source} title={draft.title} body={draft.body} exceptId={improving?.id ?? id} busy={busy} ownText={own ? `${own.title}\n\n${own.body}` : null} onImprove={improve} />
      {contactDialog}
      {request && open === 'pass-on' && (
        <ChooseWriterDialog
          request={request}
          action="pass-on"
          onClose={() => setOpen(null)}
          onReload={onConflict}
          onDone={(name) => {
            toast.success(`Passed on to ${name}`)
            navigate('/help')
          }}
        />
      )}
      {request && open === 'not-useful' && (
        <NotUsefulDialog
          request={request}
          onClose={() => setOpen(null)}
          onReload={onConflict}
          onDone={(name) => {
            toast.success(name ? `${name} is told` : 'Marked as not useful')
            navigate('/help')
          }}
        />
      )}
    </div>
  )
}
