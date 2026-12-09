import { FileUnavailableError } from '@/services/attachments.service'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AxiosError } from 'axios'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  ArrowLeft,
  CheckCircle2,
  Circle,
  Save,
  Send,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { CompanyKnowledgePdfPage } from '@/components/CompanyKnowledgePdfPage'
import {
  openCompanyKnowledgePdf,
  type OpenedCompanyKnowledgePdf,
} from '@/services/company-knowledge-pdf'
import { getApiErrorMessage } from '@/services/api'
import { useAppSelector } from '@/hooks/storeHooks'
import { subscribeCompanyKnowledgeStatus } from '@/services/company-knowledge-status.socket'
import {
  downloadCompanyKnowledgeOriginal,
  getCompanyKnowledgeReview,
  publishCompanyKnowledgeVersion,
  rejectCompanyKnowledgeVersion,
  retryCompanyKnowledgeSearchIndex,
  saveCompanyKnowledgeRevision,
  setCompanyKnowledgeFigureReviewed,
} from '@/services/company-knowledge.service'
import type {
  CompanyKnowledgeFigure,
  CompanyKnowledgeReview,
} from '@/types/companyKnowledge'
import '@/company-knowledge.css'

type FigureFilter = 'all' | 'unreviewed'

function figureRange(text: string, figureKey: string) {
  const open = new RegExp(`<!--\\s*figure:${figureKey}(?:\\s+page=\\d+)?\\s*-->`)
  const match = open.exec(text)
  if (!match) return null
  const close = text.indexOf('<!-- /figure -->', match.index)
  return {
    start: match.index,
    end: close < 0 ? match.index + match[0].length : close + '<!-- /figure -->'.length,
  }
}

function scrollTextareaTo(textarea: HTMLTextAreaElement, offset: number) {
  const style = window.getComputedStyle(textarea)
  const mirror = document.createElement('div')
  for (const property of [
    'boxSizing',
    'width',
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
    'borderTopWidth',
    'borderRightWidth',
    'borderBottomWidth',
    'borderLeftWidth',
    'fontFamily',
    'fontSize',
    'fontWeight',
    'lineHeight',
    'letterSpacing',
    'tabSize',
  ] as const)
    mirror.style[property] = style[property]
  mirror.style.position = 'absolute'
  mirror.style.visibility = 'hidden'
  mirror.style.whiteSpace = 'pre-wrap'
  mirror.style.overflowWrap = 'break-word'
  mirror.style.top = '0'
  mirror.style.left = '-9999px'
  mirror.textContent = textarea.value.slice(0, offset)
  const marker = document.createElement('span')
  marker.textContent = '​'
  mirror.appendChild(marker)
  document.body.appendChild(mirror)
  const top = marker.offsetTop
  mirror.remove()
  textarea.scrollTop = Math.max(0, top - textarea.clientHeight / 3)
}

export function CompanyKnowledgeReviewPage() {
  const versionId = Number(useParams().versionId)
  const [review, setReview] = useState<CompanyKnowledgeReview | null>(null)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveIssues, setSaveIssues] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [filter, setFilter] = useState<FigureFilter>('all')
  const [togglingKey, setTogglingKey] = useState<string | null>(null)
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [pdfError, setPdfError] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [confirming, setConfirming] = useState<'publish' | 'reject' | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [busy, setBusy] = useState(false)

  const applyLoaded = useCallback((data: CompanyKnowledgeReview) => {
    setReview(data)
    setDraft(data.text)
    setStale(false)
    setSaveIssues(null)
    setLoadError(null)
    setLoading(false)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    getCompanyKnowledgeReview(versionId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) applyLoaded(data)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setLoadError(error)
        setLoading(false)
      })
    return () => controller.abort()
  }, [versionId, applyLoaded])

  const token = useAppSelector((state) => state.auth.accessToken)
  useEffect(() => {
    if (!token) return
    return subscribeCompanyKnowledgeStatus(token, {
      onConnected: () => {},
      onStatus: (status) => {
        if (status.versionId !== versionId) return
        getCompanyKnowledgeReview(versionId)
          .then((data) =>
            setReview((current) =>
              current && current.revisionId === data.revisionId
                ? { ...current, version: data.version, publication: data.publication }
                : current,
            ),
          )
          .catch(() => undefined)
      },
    })
  }, [token, versionId])

  const load = async () => {
    setLoading(true)
    setLoadError(null)
    try {
      applyLoaded(await getCompanyKnowledgeReview(versionId))
    } catch (error) {
      setLoadError(error)
      setLoading(false)
    }
  }

  const isPdf = review?.version.contentType === 'application/pdf'
  const hasFigures = (review?.figures.length ?? 0) > 0
  useEffect(() => {
    if (!isPdf || !hasFigures) return
    const controller = new AbortController()
    let opened: OpenedCompanyKnowledgePdf | undefined
    downloadCompanyKnowledgeOriginal(versionId, controller.signal)
      .then((data) => openCompanyKnowledgePdf(data))
      .then((result) => {
        opened = result
        if (controller.signal.aborted) void result.destroy()
        else setPdf(result.document)
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setPdfError(
            failure instanceof FileUnavailableError
              ? failure.message
              : 'The original PDF could not be loaded.',
          )
      })
    return () => {
      controller.abort()
      void opened?.destroy()
      setPdf(null)
    }
  }, [versionId, isPdf, hasFigures])

  const dirty = review !== null && draft !== review.text
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const editable = review?.version.status === 'READY_FOR_REVIEW'
  const figures = useMemo(() => review?.figures ?? [], [review])
  const reviewedCount = figures.filter((figure) => figure.reviewedAt).length
  const visibleFigures =
    filter === 'unreviewed'
      ? figures.filter((figure) => !figure.reviewedAt)
      : figures
  const selected =
    figures.find((figure) => figure.figureKey === selectedKey) ?? null

  const jumpTo = (figure: CompanyKnowledgeFigure) => {
    setSelectedKey(figure.figureKey)
    const textarea = textareaRef.current
    if (!textarea) return
    const range = figureRange(draft, figure.figureKey)
    if (!range) {
      toast.error(
        `The markers for figure ${figure.ordinal} were removed from the text. Restore them before saving.`,
      )
      return
    }
    textarea.focus({ preventScroll: true })
    textarea.setSelectionRange(range.start, range.end)
    scrollTextareaTo(textarea, range.start)
  }

  const save = useCallback(async () => {
    if (!review || !dirty || saving || !editable) return
    setSaving(true)
    setSaveIssues(null)
    try {
      const saved = await saveCompanyKnowledgeRevision(
        versionId,
        review.revisionId,
        draft,
      )
      setReview(saved)
      setDraft(saved.text)
      toast.success(`Saved as revision ${saved.revisionNumber}`)
    } catch (error) {
      const status = error instanceof AxiosError ? error.response?.status : undefined
      if (status === 409) setStale(true)
      const message = getApiErrorMessage(error, 'The document could not be saved.')
      if (status === 400) setSaveIssues(message)
      else toast.error(message)
    } finally {
      setSaving(false)
    }
  }, [review, dirty, saving, editable, versionId, draft])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void save()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [save])

  const unreviewedCount = figures.length - reviewedCount
  const publishBlocker = stale
    ? 'Reload the latest revision before approving.'
    : dirty
      ? 'Save your changes before approving.'
      : unreviewedCount > 0
        ? unreviewedCount === 1
          ? 'Review the remaining figure before approving.'
          : `Review the remaining ${unreviewedCount} figures before approving.`
        : null

  const publish = async () => {
    if (!review || busy || publishBlocker) return
    setBusy(true)
    try {
      await publishCompanyKnowledgeVersion(versionId, review.revisionId)
      setConfirming(null)
      toast.success('Document approved')
      applyLoaded(await getCompanyKnowledgeReview(versionId))
    } catch (error) {
      if (error instanceof AxiosError && error.response?.status === 409)
        setStale(true)
      toast.error(getApiErrorMessage(error, 'The document could not be approved.'))
    } finally {
      setBusy(false)
    }
  }

  const retrySearch = async () => {
    if (busy) return
    setBusy(true)
    try {
      await retryCompanyKnowledgeSearchIndex(versionId)
      toast.success('Search setup will be tried again')
      applyLoaded(await getCompanyKnowledgeReview(versionId))
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Search setup could not be retried.'))
    } finally {
      setBusy(false)
    }
  }

  const reject = async () => {
    const reason = rejectReason.trim()
    if (!review || busy || !reason) return
    setBusy(true)
    try {
      await rejectCompanyKnowledgeVersion(versionId, reason)
      setConfirming(null)
      setRejectReason('')
      toast.success('Version rejected')
      applyLoaded(await getCompanyKnowledgeReview(versionId))
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The version could not be rejected.'))
    } finally {
      setBusy(false)
    }
  }

  const toggleReviewed = async (figure: CompanyKnowledgeFigure) => {
    if (!review || togglingKey) return
    setTogglingKey(figure.figureKey)
    try {
      const updated = await setCompanyKnowledgeFigureReviewed(
        versionId,
        review.revisionId,
        figure.figureKey,
        !figure.reviewedAt,
      )
      setReview((current) =>
        current && current.revisionId === updated.revisionId
          ? { ...current, figures: updated.figures }
          : updated,
      )
    } catch (error) {
      if (error instanceof AxiosError && error.response?.status === 409)
        setStale(true)
      toast.error(getApiErrorMessage(error, 'The figure could not be updated.'))
    } finally {
      setTogglingKey(null)
    }
  }

  if (!Number.isSafeInteger(versionId) || versionId <= 0)
    return <ErrorState error={null} resourceName="company document" />
  if (loading && !review)
    return <LoadingState variant="page" label="Loading document for review..." />
  if (loadError || !review)
    return (
      <ErrorState
        error={loadError}
        onRetry={() => void load()}
        resourceName="company document"
      />
    )

  return (
    <div className="ticket-workspace ck-review-page">
      <header className="page-heading ck-review-heading">
        <div>
          <Link className="ck-review-back" to="/admin/company-knowledge">
            <ArrowLeft size={14} aria-hidden="true" /> Company knowledge
          </Link>
          <h1>{review.version.documentTitle}</h1>
          <p className="muted">
            Version {review.version.versionNumber} · {review.version.originalName} ·
            Revision {review.revisionNumber}
            {review.createdBy ? ` (edited by ${review.createdBy.displayName})` : ' (extracted)'}
          </p>
        </div>
        {editable && (
          <div className="ck-review-actions">
            {dirty && <span className="quiet-note">Unsaved changes</span>}
            <button
              className={`button ${dirty ? 'primary' : 'secondary'}`}
              type="button"
              onClick={() => void save()}
              disabled={!dirty || saving || stale}
            >
              <Save size={15} aria-hidden="true" />
              {saving ? 'Saving...' : 'Save revision'}
            </button>
            <button
              className="button secondary"
              type="button"
              onClick={() => setConfirming('reject')}
              disabled={stale || busy}
            >
              <XCircle size={15} aria-hidden="true" />
              Reject
            </button>
            <button
              className="button primary"
              type="button"
              onClick={() => setConfirming('publish')}
              disabled={publishBlocker !== null || busy}
              title={publishBlocker ?? undefined}
            >
              <Send size={15} aria-hidden="true" />
              Approve
            </button>
          </div>
        )}
      </header>

      {editable && publishBlocker && !stale && (
        <p className="quiet-note ck-review-blocker">{publishBlocker}</p>
      )}

      {confirming === 'publish' && (
        <div className="panel ck-review-confirm" role="dialog" aria-label="Approve document">
          <p>
            <strong>Approve revision {review.revisionNumber}?</strong> It is then
            prepared for search and published automatically
            {review.version.versionNumber > 1
              ? ', replacing any previously published version'
              : ''}
            . It can no longer be edited after approval.
          </p>
          <div className="ck-review-confirm-actions">
            <button
              className="button secondary"
              type="button"
              onClick={() => setConfirming(null)}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              className="button primary"
              type="button"
              onClick={() => void publish()}
              disabled={busy}
            >
              {busy ? 'Approving...' : 'Approve'}
            </button>
          </div>
        </div>
      )}

      {confirming === 'reject' && (
        <form
          className="panel ck-review-confirm"
          aria-label="Reject document"
          onSubmit={(event) => {
            event.preventDefault()
            void reject()
          }}
        >
          <label className="ck-review-reason">
            <strong>Why is this version rejected?</strong>
            <textarea
              value={rejectReason}
              onChange={(event) => setRejectReason(event.target.value)}
              maxLength={1000}
              rows={3}
              placeholder="For example: wrong document, outdated policy, unreadable scan."
              autoFocus
            />
          </label>
          <div className="ck-review-confirm-actions">
            <button
              className="button secondary"
              type="button"
              onClick={() => setConfirming(null)}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              className="button danger"
              type="submit"
              disabled={busy || rejectReason.trim().length === 0}
            >
              {busy ? 'Rejecting...' : 'Reject version'}
            </button>
          </div>
        </form>
      )}

      {review.version.status === 'PUBLISHED' && (
        <div
          className={`panel ck-review-note ${
            review.publication.searchIndexStatus === 'FAILED'
              ? 'ck-review-warning'
              : 'ck-review-success'
          }`}
        >
          <span>
            {review.publication.searchIndexStatus === 'READY'
              ? 'Published and searchable.'
              : review.publication.searchIndexStatus === 'FAILED'
                ? `Approved, but search setup failed${
                    review.publication.searchIndexError
                      ? `: ${review.publication.searchIndexError}`
                      : '.'
                  }`
                : 'Approved. Preparing for search; it is published automatically when ready.'}{' '}
            Approved
            {review.publication.approvedBy
              ? ` by ${review.publication.approvedBy.displayName}`
              : ''}
            {review.publication.approvedAt
              ? ` on ${new Date(review.publication.approvedAt).toLocaleString()}`
              : ''}
            .
          </span>
          {review.publication.searchIndexStatus === 'FAILED' && (
            <button
              className="button secondary"
              type="button"
              onClick={() => void retrySearch()}
              disabled={busy}
            >
              {busy ? 'Retrying...' : 'Retry search setup'}
            </button>
          )}
        </div>
      )}
      {review.version.status === 'REJECTED' && (
        <p className="panel ck-review-note ck-review-warning">
          Rejected
          {review.publication.rejection
            ? ` by ${review.publication.rejection.rejectedBy.displayName} on ${new Date(
                review.publication.rejection.rejectedAt,
              ).toLocaleString()}${
                review.publication.rejection.reason
                  ? `: ${review.publication.rejection.reason}`
                  : ''
              }`
            : ''}
        </p>
      )}
      {review.version.status === 'DEACTIVATED' && (
        <p className="panel ck-review-note">
          This version was replaced by a newer published version and is no longer
          searchable.
        </p>
      )}
      {stale && (
        <div className="panel ck-review-note ck-review-warning" role="alert">
          <span>
            Someone else changed this document since you opened it. Copy any edits
            you need, then reload to continue from the latest revision.
          </span>
          <button className="button secondary" type="button" onClick={() => void load()}>
            Reload latest
          </button>
        </div>
      )}
      {saveIssues && (
        <div className="panel ck-review-note ck-review-warning" role="alert">
          <strong>Not saved.</strong> {saveIssues}
        </div>
      )}

      <div className={`ck-review-layout${hasFigures ? '' : ' ck-review-layout-single'}`}>
        <section className="panel ck-review-editor" aria-label="Document text">
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            readOnly={!editable}
            spellCheck
            aria-label="Document Markdown"
          />
          <p className="quiet-note">
            Edit freely, but keep the <code>&lt;!-- figure:… --&gt;</code> and{' '}
            <code>&lt;!-- /figure --&gt;</code> lines around each figure. Ctrl+S saves.
          </p>
        </section>

        {hasFigures && (
          <aside className="panel ck-review-figures" aria-label="Figures">
            <div className="ck-review-figures-heading">
              <h2>Figures</h2>
              <span className="quiet-note">
                {reviewedCount} of {figures.length} reviewed
              </span>
            </div>
            <div className="ck-review-filter" role="group" aria-label="Figure filter">
              <button
                type="button"
                className={`button secondary${filter === 'all' ? ' active' : ''}`}
                aria-pressed={filter === 'all'}
                onClick={() => setFilter('all')}
              >
                All
              </button>
              <button
                type="button"
                className={`button secondary${filter === 'unreviewed' ? ' active' : ''}`}
                aria-pressed={filter === 'unreviewed'}
                onClick={() => setFilter('unreviewed')}
              >
                Needs review ({figures.length - reviewedCount})
              </button>
            </div>

            <ul className="ck-review-figure-list">
              {visibleFigures.map((figure) => (
                <li key={figure.figureKey}>
                  <button
                    type="button"
                    className={`ck-review-figure${figure.figureKey === selectedKey ? ' selected' : ''}`}
                    onClick={() => jumpTo(figure)}
                  >
                    {figure.reviewedAt ? (
                      <CheckCircle2 size={16} className="ck-reviewed" aria-label="Reviewed" />
                    ) : (
                      <Circle size={16} className="ck-unreviewed" aria-label="Needs review" />
                    )}
                    <span className="ck-review-figure-text">
                      <strong>
                        Figure {figure.ordinal}
                        {figure.pageNumber ? ` · page ${figure.pageNumber}` : ''}
                      </strong>
                      <span>
                        {figure.caption ?? figure.description ?? 'No description yet'}
                      </span>
                    </span>
                    {!figure.description && <span className="ck-tag">No description</span>}
                    {figure.description !== null &&
                      figure.description !== figure.generatedDescription && (
                        <span className="ck-tag">Edited</span>
                      )}
                  </button>
                </li>
              ))}
              {visibleFigures.length === 0 && (
                <li className="quiet-note">Every figure has been reviewed.</li>
              )}
            </ul>

            {selected && (
              <div className="ck-review-detail">
                <div className="ck-review-detail-heading">
                  <h3>Figure {selected.ordinal}</h3>
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => void toggleReviewed(selected)}
                    disabled={!editable || stale || togglingKey !== null}
                  >
                    {selected.reviewedAt ? 'Mark as needing review' : 'Mark reviewed'}
                  </button>
                </div>
                {selected.reviewedBy && selected.reviewedAt && (
                  <p className="quiet-note">
                    Reviewed by {selected.reviewedBy.displayName} on{' '}
                    {new Date(selected.reviewedAt).toLocaleString()}
                  </p>
                )}
                {selected.classification && (
                  <p className="quiet-note">
                    Detected type: {selected.classification.replaceAll('_', ' ')}
                  </p>
                )}
                {isPdf && selected.pageNumber ? (
                  pdf ? (
                    <CompanyKnowledgePdfPage
                      key={selected.figureKey}
                      document={pdf}
                      pageNumber={selected.pageNumber}
                      boundingBox={selected.boundingBox}
                      label={`figure ${selected.ordinal}`}
                    />
                  ) : pdfError ? (
                    <p className="quiet-note">{pdfError}</p>
                  ) : (
                    <p className="quiet-note">Loading the original PDF...</p>
                  )
                ) : null}
                <h4>Saved description</h4>
                <p className="ck-review-description">
                  {selected.description ?? 'No description. Add one in the text editor.'}
                </p>
                {selected.generatedDescription &&
                  selected.description !== selected.generatedDescription && (
                    <details>
                      <summary>Original generated description</summary>
                      <p className="ck-review-description">
                        {selected.generatedDescription}
                      </p>
                    </details>
                  )}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
