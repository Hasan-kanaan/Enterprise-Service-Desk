import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AxiosError } from 'axios'
import { Check, ChevronDown, Circle } from 'lucide-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AdminDialog } from '@/components/AdminDialog'
import { CompanyKnowledgePdfPage } from '@/components/CompanyKnowledgePdfPage'
import { BackLink } from '@/components/patterns/BackLink'
import { ConfirmText } from '@/components/patterns/ConfirmText'
import { Notice } from '@/components/patterns/Notice'
import { PageHeader } from '@/components/patterns/PageHeader'
import { ReasonField } from '@/components/patterns/ReasonField'
import { SegmentedControl } from '@/components/patterns/SegmentedControl'
import { TableCard, TableCardFooter, TableCardHeader } from '@/components/patterns/TableCard'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { Badge } from '@/components/ui/badge'
import { useAppSelector } from '@/hooks/storeHooks'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { cn } from '@/lib/utils'
import { getApiErrorMessage } from '@/services/api'
import { FileUnavailableError } from '@/services/attachments.service'
import { openCompanyKnowledgePdf, type OpenedCompanyKnowledgePdf } from '@/services/company-knowledge-pdf'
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
import { formatDate } from '@/types/ticketPresentation'
import type {
  CompanyKnowledgeFigure,
  CompanyKnowledgeReview,
} from '@/types/companyKnowledge'
import '@/company-knowledge.css'
import { Button } from '@/components/ui/button'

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
  const phone = useMediaQuery('(max-width: 639px)')
  const [pane, setPane] = useState<'text' | 'figures'>('text')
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
  const aiSearchOff = review?.aiSearchSetUp === false
  const publishBlocker = stale
    ? 'Load the latest version first'
    : aiSearchOff
      ? 'Approving needs a Gemini key'
      : dirty
        ? 'Save your changes to approve'
        : unreviewedCount > 0
          ? `Review ${unreviewedCount} more ${unreviewedCount === 1 ? 'figure' : 'figures'} to approve`
          : null

  const refresh = async () => applyLoaded(await getCompanyKnowledgeReview(versionId))
  const markStale = (error: unknown) => {
    if (!(error instanceof AxiosError && error.response?.status === 409)) return
    setStale(true)
    setConfirming(null)
  }

  const retrySearch = async () => {
    if (busy) return
    setBusy(true)
    try {
      await retryCompanyKnowledgeSearchIndex(versionId)
      toast.success('Search setup will be tried again')
      await refresh()
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Search setup could not be retried.'))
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

  const { version, publication } = review
  const approved = [
    publication.approvedBy && `by ${publication.approvedBy.displayName}`,
    publication.approvedAt && `on ${formatDate(publication.approvedAt, true)}`,
  ].filter(Boolean).join(' ')
  const [statusLabel, statusTone] = versionStatus(review)
  const blockerNote = publishBlocker && !stale && <span role="status" className="text-small text-muted-foreground max-sm:text-caption">{publishBlocker}</span>
  const buttons = (
    <>
      <Button variant="destructive" onClick={() => setConfirming('reject')} disabled={stale || busy}>Reject</Button>
      <Button variant="secondary" onClick={() => void save()} disabled={!dirty || saving || stale}>{saving ? 'Saving…' : 'Save'}</Button>
      <Button onClick={() => setConfirming('publish')} disabled={publishBlocker !== null || busy}>Approve</Button>
    </>
  )
  return (
    <div className="ticket-workspace ck-review-page grid gap-6">
      <BackLink to="/admin/company-knowledge">Company knowledge</BackLink>
      <PageHeader
        title={version.documentTitle}
        description={
          <span className="flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
            <Badge tone={statusTone}>{statusLabel}</Badge>
            Version {version.versionNumber} · {version.originalName} · Revision {review.revisionNumber}
            {review.createdBy && `, edited by ${review.createdBy.displayName}`}
          </span>
        }
        actions={
          editable && !phone && (
            <>
              {blockerNote}
              {buttons}
            </>
          )
        }
      />

      {version.status === 'PUBLISHED' &&
        (publication.searchIndexStatus === 'FAILED' ? (
          <Notice
            tone="danger"
            role="status"
            title="Approved, but search setup failed"
            action={<Button variant="secondary" size="sm" onClick={() => void retrySearch()} disabled={busy}>{busy ? 'Trying…' : 'Try again'}</Button>}
          >
            {publication.searchIndexError && `${publication.searchIndexError.replace(/\.$/, '')}. `}
            {approved && `Approved ${approved}.`}
          </Notice>
        ) : publication.searchIndexStatus === 'READY' ? (
          <Notice tone="success" role="status" title="Published and searchable">{approved && `Approved ${approved}.`}</Notice>
        ) : aiSearchOff ? (
          <Notice tone="warning" role="status" title="Approved, but not live yet">
            AI search isn’t set up on the server, so people can’t find this document. It’s published by itself once that’s done. {approved && `Approved ${approved}.`}
          </Notice>
        ) : (
          <Notice tone="info" role="status" title="Approved, preparing for search">
            It’s published by itself when ready. {approved && `Approved ${approved}.`}
          </Notice>
        ))}
      {version.status === 'REJECTED' && (
        <Notice tone="danger" role="status" title="Rejected">
          {publication.rejection &&
            `${publication.rejection.reason ? `${publication.rejection.reason.replace(/\.$/, '')}. ` : ''}By ${publication.rejection.rejectedBy.displayName} on ${formatDate(publication.rejection.rejectedAt, true)}.`}
        </Notice>
      )}
      {version.status === 'DEACTIVATED' && <Notice title="Replaced by a newer version">This one is no longer searchable.</Notice>}
      {stale && (
        <Notice
          tone="warning"
          role="alert"
          title="Someone else changed this document"
          action={<Button variant="secondary" size="sm" onClick={() => void load()}>Load the latest</Button>}
        >
          Copy any edits you need, then load the latest version.
        </Notice>
      )}
      {saveIssues && <Notice tone="danger" role="alert" title="Not saved">{saveIssues}</Notice>}

      {hasFigures && (
        <SegmentedControl
          label="Show"
          className="w-full lg:hidden"
          value={pane}
          options={[['text', 'Text'], ['figures', `Figures ${figures.length}`]] as const}
          onChange={setPane}
        />
      )}
      <div className={cn('grid items-start gap-5', hasFigures && 'lg:grid-cols-[minmax(0,1fr)_400px]')}>
        <TableCard role="region" aria-label="Document text" className={cn('min-w-0', hasFigures && pane !== 'text' && 'max-lg:hidden')}>
          <TableCardHeader title="Text" actions={editable && <span className="text-caption text-muted-foreground max-sm:hidden">Ctrl+S saves</span>} />
          <textarea
            ref={textareaRef}
            className="block h-[calc(100svh-340px)] min-h-[420px] w-full resize-y border-0 bg-transparent px-6 py-4 font-mono text-[13px] leading-[1.55] whitespace-pre-wrap text-foreground outline-none [overflow-wrap:break-word] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            readOnly={!editable}
            spellCheck
            aria-label="Document Markdown"
          />
          <TableCardFooter>
            {!editable ? 'This revision can no longer be edited.' : hasFigures ? 'Keep the two “figure” lines around each figure.' : 'Saving creates a new revision.'}
          </TableCardFooter>
        </TableCard>

        {hasFigures && (
          <TableCard
            role="complementary"
            aria-label="Figures"
            className={cn('lg:sticky lg:top-18 lg:max-h-[calc(100svh-96px)] lg:overflow-y-auto', pane !== 'figures' && 'max-lg:hidden')}
          >
            <TableCardHeader title="Figures" actions={<span className="text-caption text-muted-foreground">{reviewedCount} of {figures.length} reviewed</span>} />
            <div className="flex gap-2 border-b border-border px-6 py-3" role="group" aria-label="Figure filter">
              {([['all', 'All'], ['unreviewed', `Needs review, ${unreviewedCount}`]] as const).map(([value, label]) => (
                <Button
                  key={value}
                  variant="secondary"
                  size="sm"
                  className={cn('rounded-full', filter === value && 'border-primary bg-primary-soft')}
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
            <ul className="m-0 list-none p-0">
              {visibleFigures.map((figure) => {
                const open = figure.figureKey === selectedKey
                return (
                  <li key={figure.figureKey} className={cn('border-b border-border last:border-b-0', open && 'bg-surface-2')}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => (open ? setSelectedKey(null) : jumpTo(figure))}
                      className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 border-0 bg-transparent px-6 py-2 text-left text-small text-foreground outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      {figure.reviewedAt ? (
                        <Check className="size-4 shrink-0 text-success" aria-label="Reviewed" />
                      ) : (
                        <Circle className="size-4 shrink-0 text-warning" aria-label="Needs review" />
                      )}
                      <span className="min-w-0 flex-1">
                        <strong className="font-medium">Figure {figure.ordinal}</strong>
                        {figure.pageNumber && <span className="text-muted-foreground"> · page {figure.pageNumber}</span>}
                      </span>
                      {figure.description === null || figure.description === '' ? (
                        <Badge>No description</Badge>
                      ) : (
                        figure.description !== figure.generatedDescription && <Badge>Edited</Badge>
                      )}
                      <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground', open && 'rotate-180')} aria-hidden="true" />
                    </button>
                    {open && (
                      <FigureDetail
                        figure={figure}
                        page={
                          isPdf && figure.pageNumber ? (
                            pdf ? (
                              <CompanyKnowledgePdfPage document={pdf} pageNumber={figure.pageNumber} boundingBox={figure.boundingBox} label={`figure ${figure.ordinal}`} />
                            ) : (
                              <p className="m-0 text-small text-muted-foreground">{pdfError || 'Loading the original PDF...'}</p>
                            )
                          ) : null
                        }
                        disabled={!editable || stale || togglingKey !== null}
                        onToggle={() => void toggleReviewed(figure)}
                      />
                    )}
                  </li>
                )
              })}
              {!visibleFigures.length && <li className="px-6 py-4 text-small text-muted-foreground">Every figure has been reviewed.</li>}
            </ul>
          </TableCard>
        )}
      </div>
      {editable && phone && (
        <>
          <div aria-hidden="true" className="h-16" />
          <div role="group" aria-label="Review actions" className="fixed inset-x-0 bottom-0 z-20 grid gap-2 border-t border-border bg-surface-2 p-4">
            {blockerNote}
            <div className="flex gap-2 [&>*]:min-h-11 [&>*]:flex-1">{buttons}</div>
          </div>
        </>
      )}

      {confirming === 'publish' && (
        <AdminDialog
          title="Approve this document?"
          size="confirm"
          submitLabel="Approve"
          busyLabel="Approving…"
          onClose={() => setConfirming(null)}
          submit={() =>
            publishCompanyKnowledgeVersion(versionId, review.revisionId).catch((error: unknown) => {
              markStale(error)
              throw error
            })
          }
          onDone={() => {
            setConfirming(null)
            toast.success('Document approved')
            void refresh()
          }}
        >
          <ConfirmText
            effects={[
              ...(version.versionNumber > 1 ? ['It replaces the published version, if there is one.'] : []),
              'It can’t be edited after you approve it.',
            ]}
          >
            It’s prepared for search, then published by itself.
          </ConfirmText>
        </AdminDialog>
      )}
      {confirming === 'reject' && (
        <AdminDialog
          title="Reject this version?"
          description={`${version.documentTitle} · Version ${version.versionNumber}`}
          submitLabel="Reject version"
          busyLabel="Rejecting…"
          destructive
          valid={!!rejectReason.trim()}
          missing="Write why it is rejected."
          onClose={() => setConfirming(null)}
          submit={() => rejectCompanyKnowledgeVersion(versionId, rejectReason.trim())}
          onDone={() => {
            setConfirming(null)
            setRejectReason('')
            toast.success('Version rejected')
            void refresh()
          }}
        >
          <ReasonField
            label="Why is it rejected?"
            rows={3}
            maxLength={1000}
            value={rejectReason}
            onChange={setRejectReason}
            hint="Shown on the document."
            placeholder="For example, wrong document or unreadable scan"
          />
        </AdminDialog>
      )}
    </div>
  )
}

function versionStatus({ aiSearchSetUp, version, publication }: CompanyKnowledgeReview): [string, 'success' | 'warning' | 'danger' | 'neutral' | 'info'] {
  if (version.status === 'PUBLISHED')
    return publication.searchIndexStatus === 'READY'
      ? ['Published', 'success']
      : publication.searchIndexStatus === 'FAILED'
        ? ['Search setup failed', 'danger']
        : aiSearchSetUp === false
          ? ['Not live yet', 'warning']
          : ['Preparing for search', 'info']
  if (version.status === 'REJECTED') return ['Rejected', 'danger']
  if (version.status === 'DEACTIVATED') return ['Replaced', 'neutral']
  return ['Ready for review', 'warning']
}

function FigureDetail({ figure, page, disabled, onToggle }: { figure: CompanyKnowledgeFigure; page: ReactNode; disabled: boolean; onToggle: () => void }) {
  const [original, setOriginal] = useState(false)
  const changed = !!figure.generatedDescription && figure.description !== figure.generatedDescription
  return (
    <div className="grid gap-3 px-6 pt-1 pb-4 text-small">
      {page}
      <div className="grid gap-1">
        <span className="text-caption text-muted-foreground">Description, edit it in the text</span>
        <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{figure.description || 'No description. Add one in the text.'}</p>
      </div>
      {figure.caption && <p className="m-0 text-caption text-muted-foreground">Caption: {figure.caption}</p>}
      {original && (
        <div className="grid gap-1">
          <span className="text-caption text-muted-foreground">Original description</span>
          <p className="m-0 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{figure.generatedDescription}</p>
        </div>
      )}
      {(figure.classification || (figure.reviewedBy && figure.reviewedAt)) && (
        <p className="m-0 text-caption text-muted-foreground">
          {[
            figure.classification && `Detected type: ${figure.classification.replaceAll('_', ' ')}`,
            figure.reviewedBy && figure.reviewedAt && `Reviewed by ${figure.reviewedBy.displayName} on ${formatDate(figure.reviewedAt, true)}`,
          ].filter(Boolean).join(' · ')}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {changed ? (
          <Button variant="link" aria-expanded={original} onClick={() => setOriginal(!original)}>
            {original ? 'Hide the original description' : 'Show the original description'}
          </Button>
        ) : (
          <span />
        )}
        <Button variant={figure.reviewedAt ? 'secondary' : 'default'} size="sm" disabled={disabled} onClick={onToggle}>
          {figure.reviewedAt ? 'Mark as needing review' : 'Mark reviewed'}
        </Button>
      </div>
    </div>
  )
}
