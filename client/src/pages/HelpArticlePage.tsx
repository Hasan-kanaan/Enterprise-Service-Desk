import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Pencil } from 'lucide-react'
import { toast } from 'sonner'
import '@/help.css'
import { useResource } from '@/hooks/useResource'
import { ArticleBody } from '@/components/ArticleBody'
import { HelpfulPrompt } from '@/components/HelpfulPrompt'
import { Modal } from '@/components/Modal'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { getApiErrorMessage } from '@/services/api'
import {
  HELP_SOLVED_CHANNEL,
  recordHelpOpen,
  recordHelpSolved,
  getHelpArticle,
  getHelpVersion,
  getHelpVersions,
  helpfulShare,
  helpStatusLabels,
  isManaged,
  requestHelpChanges,
  restoreHelpVersion,
  runHelpAction,
  type HelpAction,
  type HelpArticleVersion,
  type ManagedHelpArticle,
  type PublishedHelpArticle,
} from '@/services/help.service'
import { formatDate } from '@/types/ticketPresentation'

function feedbackLabel(counts: { helpful: number; notHelpful: number }) {
  const share = helpfulShare(counts)
  return share === null
    ? 'No feedback yet'
    : `${share}% found it helpful (${counts.helpful} yes, ${counts.notHelpful} no)`
}

export function HelpArticlePage() {
  const id = Number(useParams().articleId)
  const resource = useResource(
    useCallback((signal: AbortSignal) => getHelpArticle(id, signal), [id]),
  )
  const article = resource.data
  const fromSuggestion = useSearchParams()[0].get('from') === 'suggestion'
  return (
    <div className="help-article">
      <Link className="text-button" to="/help">
        <ArrowLeft size={15} aria-hidden="true" /> Help center
      </Link>
      {resource.loading && !article ? (
        <LoadingState label="Loading article..." />
      ) : resource.error && !article ? (
        <ErrorState error={resource.error} onRetry={resource.reload} resourceName="article" />
      ) : article && isManaged(article) ? (
        <ManagedArticle article={article} onChanged={resource.reload} />
      ) : (
        article && (
          <ReaderArticle article={article} fromSuggestion={fromSuggestion} />
        )
      )}
    </div>
  )
}

function ManagedArticle({ article, onChanged }: { article: ManagedHelpArticle; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [changes, setChanges] = useState<string | null>(null)
  const manager = article.canPublish
  const { status } = article
  const run = async (label: string, action: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await action()
      toast.success(label)
      onChanged()
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'That did not work. Reload and try again.'))
      onChanged()
    } finally {
      setBusy(false)
    }
  }
  const act = (action: HelpAction, label: string) => () =>
    void run(label, () => runHelpAction(article.id, action))
  const editable = status === 'DRAFT' || status === 'PUBLISHED' || (status === 'IN_REVIEW' && manager)
  return (
    <>
      <header className="page-heading">
        <div>
          <h1>{article.current.title}</h1>
          <p className="muted">
            <span className="help-badge">{helpStatusLabels[status]}</span>{' '}
            {article.live && status !== 'PUBLISHED' && status !== 'ARCHIVED' && (
              <span className="help-badge live">Live</span>
            )}{' '}
            Written by {article.author.displayName} · Version {article.current.versionNumber}
            {article.publishedAt && ` · Published ${formatDate(article.publishedAt)}`}
            {' · '}
            {feedbackLabel(article.feedback)}
            {article.sourceTicketId && (
              <>
                {' · From '}
                <Link to={`/work/tickets/${article.sourceTicketId}`}>ticket #{article.sourceTicketId}</Link>
              </>
            )}
          </p>
        </div>
      </header>
      {status === 'DRAFT' && article.reviewNote && (
        <div className="notice warning" role="status">
          <strong>Changes requested:</strong> {article.reviewNote}
        </div>
      )}
      {article.live && (status === 'DRAFT' || status === 'IN_REVIEW') && (
        <div className="notice">
          Employees still see the published version until these changes are published.
        </div>
      )}
      {status === 'IN_REVIEW' && !manager && (
        <div className="notice">Waiting for a manager to review. Editing is locked until then.</div>
      )}
      <section className="panel">
        <div className="help-actions" aria-label="Article actions">
          {editable && (
            <Link className="button secondary" to={`/help/${article.id}/edit`}>
              <Pencil size={15} aria-hidden="true" /> Edit
            </Link>
          )}
          {status === 'DRAFT' && (
            <button className="button secondary" disabled={busy} onClick={act('submit', 'Sent for review')}>
              Send for review
            </button>
          )}
          {manager && (status === 'DRAFT' || status === 'IN_REVIEW') && (
            <button className="button" disabled={busy} onClick={act('publish', 'Article published')}>
              Publish
            </button>
          )}
          {manager && status === 'IN_REVIEW' && (
            <button className="button secondary" disabled={busy} onClick={() => setChanges('')}>
              Request changes
            </button>
          )}
          {manager && status !== 'ARCHIVED' && (
            <button className="button secondary" disabled={busy} onClick={act('archive', 'Article archived')}>
              Archive
            </button>
          )}
          {manager && status === 'ARCHIVED' && (
            <button className="button secondary" disabled={busy} onClick={act('restore', 'Article restored')}>
              Restore
            </button>
          )}
        </div>
      </section>
      <article className="panel">
        <ArticleBody text={article.current.body} />
        {article.live && <HelpfulPrompt articleId={article.id} initial={article.myFeedback} />}
      </article>
      <VersionHistory article={article} busy={busy} onRestore={(versionId) =>
        void run('Old version restored as a new draft', () => restoreHelpVersion(article.id, versionId))
      } />
      {changes !== null && (
        <Modal title="Request changes" onClose={() => setChanges(null)} busy={busy}>
          <form
            className="help-editor"
            onSubmit={(event) => {
              event.preventDefault()
              if (!changes.trim()) return
              void run('Sent back to the author', () => requestHelpChanges(article.id, changes.trim())).then(() =>
                setChanges(null),
              )
            }}
          >
            <label className="field">
              <span>What needs to change?</span>
              <textarea
                aria-label="Requested changes"
                rows={4}
                maxLength={2000}
                value={changes}
                onChange={(event) => setChanges(event.target.value)}
              />
            </label>
            <button className="button" type="submit" disabled={busy || !changes.trim()}>
              Send back
            </button>
          </form>
        </Modal>
      )}
    </>
  )
}

function VersionHistory({
  article,
  busy,
  onRestore,
}: {
  article: ManagedHelpArticle
  busy: boolean
  onRestore: (versionId: number) => void
}) {
  const versions = useResource(
    useCallback((signal: AbortSignal) => getHelpVersions(article.id, signal), [article.id]),
    article.current.id,
  )
  const [viewing, setViewing] = useState<HelpArticleVersion | null>(null)
  const canRestore = article.status !== 'ARCHIVED' && (article.status !== 'IN_REVIEW' || article.canPublish)
  return (
    <section className="panel" aria-labelledby="help-versions-heading">
      <h2 id="help-versions-heading">Version history</h2>
      {versions.error ? (
        <ErrorState error={versions.error} onRetry={versions.reload} resourceName="version history" />
      ) : (
        <ol className="help-versions">
          {versions.data?.map((version) => (
            <li key={version.id}>
              <span>
                <strong>Version {version.versionNumber}</strong> · {version.title} ·{' '}
                {version.createdBy.displayName} · {formatDate(version.createdAt, true)}{' '}
                {version.current && <span className="help-badge">Current</span>}{' '}
                {version.published && <span className="help-badge live">Published</span>}
              </span>
              <span className="help-actions">
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    void getHelpVersion(article.id, version.id).then(setViewing, (error: unknown) =>
                      toast.error(getApiErrorMessage(error, 'Could not load that version')),
                    )
                  }
                >
                  View version {version.versionNumber}
                </button>
                {canRestore && !version.current && (
                  <button type="button" className="text-button" disabled={busy} onClick={() => onRestore(version.id)}>
                    Restore version {version.versionNumber}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      {viewing && (
        <Modal title={`Version ${viewing.versionNumber}: ${viewing.title}`} onClose={() => setViewing(null)}>
          <p className="muted">
            Saved by {viewing.createdBy.displayName} on {formatDate(viewing.createdAt, true)}
          </p>
          <ArticleBody text={viewing.body} />
        </Modal>
      )}
    </section>
  )
}

function ReaderArticle({
  article,
  fromSuggestion,
}: {
  article: PublishedHelpArticle
  fromSuggestion: boolean
}) {
  const [solved, setSolved] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    // Counting is best effort; reading never depends on it.
    recordHelpOpen(article.id, fromSuggestion ? 'suggestion' : 'other').catch(() => undefined)
  }, [article.id, fromSuggestion])
  const markSolved = async () => {
    setBusy(true)
    try {
      await recordHelpSolved(article.id)
      setSolved(true)
      if ('BroadcastChannel' in window) {
        const channel = new BroadcastChannel(HELP_SOLVED_CHANNEL)
        channel.postMessage({ articleId: article.id })
        channel.close()
      }
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not save that'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <article className="panel">
      <h1>{article.title}</h1>
      <p className="muted">Updated {formatDate(article.updatedAt)}</p>
      <ArticleBody text={article.body} />
      <HelpfulPrompt articleId={article.id} initial={article.myFeedback} fromSuggestion={fromSuggestion} />
      {fromSuggestion && (
        <div className="solved-prompt">
          {solved ? (
            <p role="status">
              Glad it's sorted. Your ticket draft was discarded, so nothing was sent to support. You can close this tab.
            </p>
          ) : (
            <>
              <p className="small muted">Did this fix the problem you were about to report?</p>
              <button type="button" className="button primary" disabled={busy} onClick={() => void markSolved()}>
                This solved my problem
              </button>
            </>
          )}
        </div>
      )}
    </article>
  )
}
