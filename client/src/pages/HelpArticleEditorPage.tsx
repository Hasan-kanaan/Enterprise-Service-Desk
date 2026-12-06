import { useCallback, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { toast } from 'sonner'
import '@/help.css'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import { getTicket, getTicketHistory, getTicketOptions } from '@/services/tickets.service'
import {
  createHelpArticle,
  getHelpArticle,
  isManaged,
  updateHelpArticle,
  type HelpArticleInput,
} from '@/services/help.service'

type Draft = HelpArticleInput & { expectedVersionId?: number; sourceTicketId?: number }

/** Prefills a new article from a resolved ticket: its title and resolution summary. */
async function draftFromTicket(ticketId: number, signal: AbortSignal): Promise<Draft> {
  const [ticket, history] = await Promise.all([getTicket(ticketId, signal), getTicketHistory(ticketId, signal)])
  const summary = history.cycles.find((cycle) => cycle.resolutionSummary)?.resolutionSummary ?? ''
  return {
    title: ticket.title.slice(0, 200),
    body: summary,
    categoryId: ticket.categoryId,
    sourceTicketId: ticketId,
  }
}

export function HelpArticleEditorPage() {
  const params = useParams()
  const [search] = useSearchParams()
  const id = params.articleId ? Number(params.articleId) : null
  const fromTicket = Number(search.get('fromTicket')) || null
  const loader = useCallback(
    async (signal: AbortSignal): Promise<Draft> => {
      if (id) {
        const article = await getHelpArticle(id, signal)
        if (!isManaged(article)) throw new Error('Only support staff can edit articles')
        return {
          title: article.current.title,
          body: article.current.body,
          categoryId: article.categoryId,
          expectedVersionId: article.current.id,
        }
      }
      if (fromTicket) return draftFromTicket(fromTicket, signal)
      return { title: '', body: '', categoryId: null }
    },
    [id, fromTicket],
  )
  const initial = useResource(loader)
  const options = useResource(getTicketOptions)
  return (
    <div className="help-article">
      <Link className="text-button" to={id ? `/help/${id}` : '/help'}>
        <ArrowLeft size={15} aria-hidden="true" /> {id ? 'Back to article' : 'Help center'}
      </Link>
      <h1>{id ? 'Edit article' : 'New article'}</h1>
      {initial.loading && !initial.data ? (
        <LoadingState label="Loading..." />
      ) : initial.error ? (
        <ErrorState error={initial.error} onRetry={initial.reload} resourceName="article" />
      ) : (
        initial.data && (
          <Editor
            key={initial.data.expectedVersionId ?? 'new'}
            id={id}
            initial={initial.data}
            categories={options.data?.categories ?? []}
            onConflict={initial.reload}
          />
        )
      )}
    </div>
  )
}

function Editor({
  id,
  initial,
  categories,
  onConflict,
}: {
  id: number | null
  initial: Draft
  categories: { id: number; name: string }[]
  onConflict: () => void
}) {
  const navigate = useNavigate()
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const valid = draft.title.trim().length >= 3 && draft.body.trim().length > 0
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid || busy) return
    setBusy(true)
    try {
      const input = { title: draft.title, body: draft.body, categoryId: draft.categoryId }
      const saved = id
        ? await updateHelpArticle(id, input, draft.expectedVersionId!)
        : await createHelpArticle({ ...input, sourceTicketId: draft.sourceTicketId ?? null })
      toast.success(id ? 'Saved as a new version' : 'Draft created')
      navigate(`/help/${saved.id}`)
    } catch (error) {
      if (getApiStatus(error) === 409) setConflict(true)
      toast.error(getApiErrorMessage(error, 'Could not save the article'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="panel help-editor" onSubmit={save}>
      {draft.sourceTicketId && (
        <div className="notice">
          Started from ticket #{draft.sourceTicketId}. Remove names, contact details and anything
          specific to one person before sending it for review.
        </div>
      )}
      {conflict && (
        <div className="notice warning" role="alert">
          Someone else saved a newer version. Copy your changes, then{' '}
          <button type="button" className="text-button" onClick={onConflict}>reload the latest version</button>.
        </div>
      )}
      <label className="field">
        <span>Title</span>
        <input
          aria-label="Article title"
          value={draft.title}
          maxLength={200}
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
        />
      </label>
      <label className="field">
        <span>Category (optional)</span>
        <select
          aria-label="Article category"
          value={draft.categoryId ?? ''}
          onChange={(event) => setDraft({ ...draft, categoryId: Number(event.target.value) || null })}
        >
          <option value="">No category</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>{category.name}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Article</span>
        <textarea
          aria-label="Article text"
          value={draft.body}
          maxLength={50000}
          onChange={(event) => setDraft({ ...draft, body: event.target.value })}
          placeholder={'Explain the fix step by step.\n\nStart lines with "- " for bullets or "1. " for numbered steps.'}
        />
      </label>
      <div className="help-actions">
        <button type="submit" className="button" disabled={!valid || busy}>
          {busy ? 'Saving…' : id ? 'Save new version' : 'Create draft'}
        </button>
      </div>
    </form>
  )
}
