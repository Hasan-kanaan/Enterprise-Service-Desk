import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { CircleCheck, Pencil } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { ActionMenu, ActionMenuItem } from '@/components/ActionMenu'
import { AdminDialog } from '@/components/AdminDialog'
import { ArticleBody } from '@/components/ArticleBody'
import { Avatar } from '@/components/Avatar'
import { HelpfulPrompt } from '@/components/HelpfulPrompt'
import { Modal } from '@/components/Modal'
import { BackLink } from '@/components/patterns/BackLink'
import { Disclosure } from '@/components/patterns/DetailCard'
import { Notice } from '@/components/patterns/Notice'
import { PageHeader } from '@/components/patterns/PageHeader'
import { ReasonField } from '@/components/patterns/ReasonField'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { ErrorState, LoadingState, StatusBadge } from '@/components/TicketUI'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import {
  getHelpArticle,
  getHelpVersion,
  getHelpVersions,
  HELP_SOLVED_CHANNEL,
  helpfulShare,
  helpStatusLabels,
  isManaged,
  recordHelpOpen,
  recordHelpSolved,
  requestHelpChanges,
  restoreHelpVersion,
  runHelpAction,
  type HelpAction,
  type HelpArticleStatus,
  type HelpArticleVersion,
  type ManagedHelpArticle,
  type PublishedHelpArticle,
} from '@/services/help.service'
import { rejectArticle } from '@/services/articleRequests.service'
import { useAppSelector } from '@/hooks/storeHooks'
import { useSendForReview } from '@/hooks/useSendForReview'
import { getTicketOptions } from '@/services/tickets.service'
import { formatDate } from '@/types/ticketPresentation'

const statusTones: Record<HelpArticleStatus, 'success' | 'warning' | 'neutral'> = {
  PUBLISHED: 'success',
  IN_REVIEW: 'warning',
  DRAFT: 'neutral',
  ARCHIVED: 'neutral',
}

function feedbackLabel(counts: { helpful: number; notHelpful: number }) {
  const share = helpfulShare(counts)
  return share === null ? '—' : `${share}% (${counts.helpful} yes, ${counts.notHelpful} no)`
}

export function HelpArticlePage() {
  const id = Number(useParams().articleId)
  const resource = useResource(useCallback((signal: AbortSignal) => getHelpArticle(id, signal), [id]))
  const article = resource.data
  const fromSuggestion = useSearchParams()[0].get('from') === 'suggestion'
  return (
    <div className="help-article grid gap-6">
      <BackLink to="/help">Help center</BackLink>
      {resource.loading && !article ? (
        <LoadingState label="Loading article..." />
      ) : resource.error && !article ? (
        <ErrorState error={resource.error} onRetry={resource.reload} resourceName="article" />
      ) : article && isManaged(article) ? (
        <ManagedArticle article={article} onChanged={resource.reload} />
      ) : (
        article && <ReaderArticle article={article} fromSuggestion={fromSuggestion} />
      )}
    </div>
  )
}

function ManagedArticle({ article, onChanged }: { article: ManagedHelpArticle; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [changes, setChanges] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [sendForReview, contactDialog] = useSendForReview()
  const me = useAppSelector((state) => state.auth.user?.id)
  const phone = useMediaQuery('(max-width: 639px)')
  const { status, canPublish: manager, ticketRequest } = article
  const fromTicket = ticketRequest?.stage === 'WRITING' && ticketRequest.writer?.id === me ? ticketRequest.ticketId : null
  const reader = ticketRequest?.writer?.displayName ?? article.author.displayName
  const run = async (label: string, action: () => Promise<unknown>) => {
    setBusy(true)
    try {
      if ((await action()) !== false) toast.success(label)
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'That did not work. Reload and try again.'))
    } finally {
      setBusy(false)
      onChanged()
    }
  }
  const act = (action: HelpAction, label: string) => () => void run(label, () => runHelpAction(article.id, action))
  const editable = status === 'DRAFT' || status === 'PUBLISHED' || (status === 'IN_REVIEW' && manager)
  const hasButtons = editable || (manager && status === 'ARCHIVED')
  const buttons = (
    <>
      {editable && (
        <Button asChild variant="secondary">
          <Link to={fromTicket ? `/help/from-ticket/${fromTicket}` : `/help/${article.id}/edit`}>
            <Pencil aria-hidden="true" />
            Edit
          </Link>
        </Button>
      )}
      {status === 'DRAFT' && (
        <Button variant={manager ? 'secondary' : 'default'} disabled={busy} onClick={() => void run('Sent for review', () => sendForReview(article.id))}>Send for review</Button>
      )}
      {manager && status === 'IN_REVIEW' && (
        <Button variant="secondary" disabled={busy} onClick={() => setChanges('')}>Request changes</Button>
      )}
      {manager && !phone && ticketRequest?.stage === 'IN_REVIEW' && (
        <Button variant="destructive" disabled={busy} onClick={() => setRejecting('')}>Reject</Button>
      )}
      {manager && (status === 'DRAFT' || status === 'IN_REVIEW') && (
        <Button disabled={busy} onClick={act('publish', 'Article published')}>Publish</Button>
      )}
      {manager && status === 'ARCHIVED' && (
        <Button variant="secondary" disabled={busy} onClick={act('restore', 'Article restored')}>Restore</Button>
      )}
    </>
  )
  return (
    <>
      <PageHeader
        title={article.current.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={statusTones[status]}>{helpStatusLabels[status]}</Badge>
            Version {article.current.versionNumber}
          </span>
        }
        actions={
          <>
            {!phone && buttons}
            {manager && status !== 'ARCHIVED' && (
              <ActionMenu label="More actions" heading={article.current.title}>
                {phone && ticketRequest?.stage === 'IN_REVIEW' && <ActionMenuItem destructive disabled={busy} onClick={() => setRejecting('')}>Reject</ActionMenuItem>}
                <ActionMenuItem disabled={busy} onClick={act('archive', 'Article archived')}>Archive</ActionMenuItem>
              </ActionMenu>
            )}
          </>
        }
      />
      <ArticleNotice article={article} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <TableCard role="article" aria-label={article.current.title}>
          <div className="px-6 max-sm:px-4 py-5"><ArticleBody text={article.current.body} /></div>
          {article.live && (
            <div className="border-t border-border px-6 max-sm:px-4 py-4 [&_.helpful-prompt]:m-0 [&_.helpful-prompt]:border-0 [&_.helpful-prompt]:p-0">
              <HelpfulPrompt articleId={article.id} articleTitle={article.current.title} initial={article.myFeedback} />
            </div>
          )}
        </TableCard>
        <div className="grid min-w-0 gap-5">
          <ArticleDetails article={article} />
          <VersionHistory
            article={article}
            busy={busy}
            onRestore={(versionId) => void run('Old version restored as a new draft', () => restoreHelpVersion(article.id, versionId))}
          />
        </div>
      </div>
      {phone && hasButtons && (
        <>
          <div aria-hidden="true" className="h-14" />
          <div role="group" aria-label="Article actions" className="article-actions fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-border bg-surface-2 p-4 [&>*]:min-h-11 [&>*]:flex-1">
            {buttons}
          </div>
        </>
      )}
      {changes !== null && (
        <AdminDialog
          title="Request changes"
          description={article.current.title}
          submitLabel="Send back"
          busyLabel="Sending…"
          valid={!!changes.trim()}
          missing="Write what needs to change."
          onClose={() => setChanges(null)}
          submit={() => requestHelpChanges(article.id, changes.trim())}
          onDone={() => {
            toast.success('Sent back to the author')
            setChanges(null)
            onChanged()
          }}
        >
          <ReasonField
            label="What needs to change?"
            ariaLabel="Requested changes"
            rows={4}
            maxLength={2000}
            value={changes}
            onChange={setChanges}
            hint={`${reader} sees this.`}
          />
        </AdminDialog>
      )}
      {rejecting !== null && (
        <AdminDialog
          title="Reject this article"
          description={article.current.title}
          submitLabel="Reject"
          busyLabel="Rejecting…"
          destructive
          valid={rejecting.trim().length >= 10}
          missing="Write at least 10 characters."
          onClose={() => setRejecting(null)}
          submit={() => rejectArticle(article.id, rejecting.trim())}
          onDone={() => {
            toast.success('Article rejected')
            setRejecting(null)
            onChanged()
          }}
        >
          <ReasonField
            label="Why?"
            ariaLabel="Why the article is rejected"
            rows={3}
            maxLength={2000}
            value={rejecting}
            onChange={setRejecting}
            hint={`${reader} sees this.`}
          />
          <p className="m-0 text-small text-muted-foreground">
            {article.live ? 'The published version stays as it is.' : 'The draft is archived.'} Someone can write a new article from the ticket.
          </p>
        </AdminDialog>
      )}
      {contactDialog}
    </>
  )
}

function ArticleNotice({ article }: { article: ManagedHelpArticle }) {
  const { status, canPublish, submittedBy, live, published, reviewNote, ticketRequest } = article
  return (
    <>
      {status === 'DRAFT' && reviewNote && <Notice tone="warning" role="status" title="Changes requested">{reviewNote}</Notice>}
      {status === 'IN_REVIEW' &&
        (canPublish ? (
          <Notice tone="info" role="status" title="Ready for your review">{submittedBy ? `${submittedBy.displayName} sent this to be published.` : 'This was sent to be published.'}</Notice>
        ) : (
          <Notice role="status" title="Waiting for a manager to review">Nobody but a manager can edit it until then.</Notice>
        ))}
      {live && (status === 'DRAFT' || status === 'IN_REVIEW') && (
        <Notice title={published ? `Employees still see version ${published.versionNumber}` : 'Employees still see the published version'}>
          They see this one after it’s published.
        </Notice>
      )}
      {status === 'ARCHIVED' && ticketRequest?.stage === 'REJECTED' && <Notice tone="warning" title="Rejected">{ticketRequest.reason ?? '—'}</Notice>}
      {status === 'ARCHIVED' && <Notice title="This article is archived">Employees can’t see it.</Notice>}
    </>
  )
}

function ArticleDetails({ article }: { article: ManagedHelpArticle }) {
  const options = useResource(getTicketOptions)
  const { ticketRequest } = article
  const ticketId = article.sourceTicketId ?? ticketRequest?.ticketId
  const rows: [string, ReactNode][] = [
    ['Status', <Badge tone={statusTones[article.status]}>{helpStatusLabels[article.status]}</Badge>],
    ['Category', options.data?.categories.find((item) => item.id === article.categoryId)?.name ?? '—'],
    [
      'Written by',
      <span className="flex items-center gap-2">
        <Avatar displayName={article.author.displayName} size={20} />
        {article.author.displayName}
      </span>,
    ],
    ['Published', article.publishedAt ? formatDate(article.publishedAt) : '—'],
    ['Helpful', feedbackLabel(article.feedback)],
    ['From ticket', ticketId ? <Link to={`/work/tickets/${ticketId}`}>#{ticketId}</Link> : '—'],
    ...(ticketRequest?.stage === 'IN_REVIEW'
      ? ([
          ['Ticket now', <StatusBadge status={ticketRequest.ticketStatus} />],
          ...(ticketRequest.rating !== undefined ? [['Ticket rating', ticketRequest.rating === null ? '—' : `${ticketRequest.rating} of 5 stars`]] : []),
        ] as [string, ReactNode][])
      : []),
  ]
  return (
    <SideCard title="Details">
      <dl className="m-0 grid gap-3 px-6 py-4 text-small max-sm:border-t max-sm:border-border max-sm:px-4">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="m-0 [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
    </SideCard>
  )
}

function SideCard({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  const phone = useMediaQuery('(max-width: 639px)')
  return (
    <TableCard role="region" aria-label={title}>
      {phone ? (
        <Disclosure title={title} count={count} flush>{children}</Disclosure>
      ) : (
        <>
          <TableCardHeader title={title} count={count} />
          {children}
        </>
      )}
    </TableCard>
  )
}

function VersionHistory({ article, busy, onRestore }: { article: ManagedHelpArticle; busy: boolean; onRestore: (versionId: number) => void }) {
  const versions = useResource(
    useCallback((signal: AbortSignal) => getHelpVersions(article.id, signal), [article.id]),
    Date.parse(article.updatedAt),
  )
  const [viewing, setViewing] = useState<HelpArticleVersion | null>(null)
  const canRestore = article.status !== 'ARCHIVED' && (article.status !== 'IN_REVIEW' || article.canPublish)
  const view = (versionId: number) =>
    void getHelpVersion(article.id, versionId).then(setViewing, (error: unknown) =>
      toast.error(getApiErrorMessage(error, 'Could not load that version')),
    )
  return (
    <>
      <SideCard title="Versions" count={versions.data?.length}>
        {versions.error ? (
          <ErrorState error={versions.error} onRetry={versions.reload} resourceName="version history" />
        ) : (
          <ol className="help-versions m-0 list-none p-0 max-sm:border-t max-sm:border-border">
            {versions.data?.map((version) => (
              <li key={version.id} className="flex items-center gap-2 border-b border-border py-2.5 pr-2 pl-6 max-sm:pl-4 last:border-b-0">
                <span className="grid min-w-0 flex-1 gap-0.5 text-caption text-muted-foreground">
                  <span className="flex flex-wrap items-center gap-2 text-small font-medium text-foreground">
                    Version {version.versionNumber}
                    {version.published && article.live ? <Badge tone="success">Live</Badge> : version.current && <Badge>Current</Badge>}
                  </span>
                  <span>{version.createdBy.displayName} · {formatDate(version.createdAt, true)}</span>
                  {version.title !== article.current.title && <span className="truncate" title={version.title}>Title was “{version.title}”</span>}
                </span>
                <ActionMenu label={`Actions for version ${version.versionNumber}`} heading={`Version ${version.versionNumber}`}>
                  <ActionMenuItem onClick={() => view(version.id)}>View version {version.versionNumber}</ActionMenuItem>
                  {canRestore && !version.current && (
                    <ActionMenuItem disabled={busy} onClick={() => onRestore(version.id)}>Restore as a new draft</ActionMenuItem>
                  )}
                </ActionMenu>
              </li>
            ))}
          </ol>
        )}
      </SideCard>
        {viewing && (
          <Modal
            title={viewing.title}
            size="large"
            description={`Version ${viewing.versionNumber} · Saved by ${viewing.createdBy.displayName} on ${formatDate(viewing.createdAt, true)}`}
            onClose={() => setViewing(null)}
          >
            <ArticleBody text={viewing.body} />
            <div className="form-footer">
              {canRestore && viewing.id !== article.current.id && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    onRestore(viewing.id)
                    setViewing(null)
                  }}
                >
                  Restore as a new draft
                </Button>
              )}
              <Button onClick={() => setViewing(null)}>Close</Button>
            </div>
          </Modal>
        )}
    </>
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
  const options = useResource(getTicketOptions)
  const category = article.categoryId
    ? options.data?.categories.find((item) => item.id === article.categoryId)?.name
    : undefined
  useEffect(() => {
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
    <article className="grid max-w-[720px] gap-6">
      <header className="grid gap-2">
        <h1 className="m-0 text-h1 text-foreground">{article.title}</h1>
        <p className="m-0 flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
          {category && (
            <>
              <Badge tone="neutral">{category}</Badge>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span>Updated {formatDate(article.updatedAt)}</span>
        </p>
      </header>
      <div>
        <ArticleBody text={article.body} />
        {fromSuggestion && (
          <div className="solved-prompt mt-6 flex flex-wrap items-center gap-3 rounded-lg bg-success-soft px-4 py-3 text-body text-foreground">
            <CircleCheck className="size-5 shrink-0 text-success" aria-hidden="true" />
            {solved ? (
              <p role="status" className="m-0 min-w-0 flex-1">
                Glad it's sorted. If you had started a request, that draft was discarded. You can close this tab.
              </p>
            ) : (
              <>
                <p className="m-0 min-w-0 flex-1 basis-56">Did this fix the problem you were about to report?</p>
                <Button type="button" className="ml-auto" disabled={busy} onClick={() => void markSolved()}>
                  This solved my problem
                </Button>
              </>
            )}
          </div>
        )}
        <HelpfulPrompt articleId={article.id} articleTitle={article.title} initial={article.myFeedback} fromSuggestion={fromSuggestion} />
      </div>
    </article>
  )
}
