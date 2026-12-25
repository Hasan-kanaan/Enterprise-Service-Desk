import { useId, useState, type ReactNode } from 'react'
import { BookOpen } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { EmptyState } from '@/components/patterns/EmptyState'
import { Pagination } from '@/components/patterns/Pagination'
import { RefreshSurface } from '@/components/RefreshSurface'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { Button } from '@/components/ui/button'
import { useAppSelector } from '@/hooks/storeHooks'
import { useNumberedList } from '@/hooks/useNumberedList'
import { unsourcedReason } from '@/lib/analytics-tables'
import { getApiErrorMessage } from '@/services/api'
import { MISSING_ARTICLES, setQuestionDismissed, UNSOURCED_TICKETS, type MissingArticle, type UnsourcedTicket } from '@/services/help.service'
import { formatDate } from '@/types/ticketPresentation'

type Row = { id: number; name: string; text: ReactNode }

export function MissingArticles({ days }: { days?: string }) {
  const admin = useAppSelector((state) => state.auth.user?.role) === 'SUPER_ADMIN'
  return (
    <>
      <QuestionList<MissingArticle>
        title="Asked in the assistant"
        url={MISSING_ARTICLES}
        days={days}
        pageName="page"
        empty="Questions the assistant can’t answer appear here."
        row={(item) => ({
          id: item.id,
          name: item.question,
          text: (
            <>
              <span className="text-body font-medium [overflow-wrap:anywhere]">{item.question}</span>
              <span className="text-caption text-muted-foreground">
                Asked by {item.people} {item.people === 1 ? 'person' : 'people'} · Last asked {formatDate(item.lastAskedAt)}
              </span>
              {item.answeredBy && (
                <span className="text-small [overflow-wrap:anywhere]">
                  Answered by <Link to={`/help/${item.answeredBy.id}`} className="inline-block text-primary max-sm:py-3.5">{item.answeredBy.title}</Link>
                </span>
              )}
            </>
          ),
        })}
      />
      <QuestionList<UnsourcedTicket>
        title="Tickets where the AI had no source"
        url={UNSOURCED_TICKETS}
        days={days}
        pageName="ticketPage"
        empty="Tickets appear here when a suggested solution has only general advice, or is rated not answered or out of date."
        row={(item) => ({
          id: item.ticketId,
          name: item.title,
          text: (
            <>
              <Link
                to={`${admin ? '/admin' : '/work'}/tickets/${item.ticketId}`}
                className="text-body font-medium text-primary [overflow-wrap:anywhere] max-sm:py-3"
              >
                #{item.ticketId} {item.title}
              </Link>
              <span className="text-caption text-muted-foreground [overflow-wrap:anywhere]">
                {item.category} · {unsourcedReason(item)} · {formatDate(item.at)}
              </span>
            </>
          ),
        })}
      />
    </>
  )
}

function QuestionList<T>({
  title,
  url,
  days,
  pageName,
  empty,
  row,
}: {
  title: string
  url: string
  days?: string
  pageName: string
  empty: string
  row: (item: T) => Row
}) {
  const heading = useId()
  const role = useAppSelector((state) => state.auth.user?.role)
  const list = useNumberedList<T>(url, { days }, undefined, pageName)
  const [busy, setBusy] = useState(false)
  const setDismissed = async (id: number, dismissed: boolean) => {
    setBusy(true)
    try {
      await setQuestionDismissed(url, id, dismissed)
      if (dismissed)
        toast.success(url === UNSOURCED_TICKETS ? 'Ticket dismissed from this list' : 'Question dismissed', {
          duration: 10_000,
          action: { label: 'Undo', onClick: () => void setDismissed(id, false) },
        })
      list.reload()
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not save this change'))
    } finally {
      setBusy(false)
    }
  }
  const content = () => {
    if (list.loading && !list.items.length) return <LoadingState label="Loading questions..." />
    if (list.error && !list.items.length) return <ErrorState error={list.error} onRetry={list.reload} resourceName="question" />
    if (!list.items.length) return <EmptyState icon={BookOpen} title={days ? 'Nothing in this period' : 'Nothing open'} description={empty} />
    return (
      <RefreshSurface busy={list.refreshing}>
        <ul aria-labelledby={heading} className="missing-articles m-0 list-none p-0">
          {list.items.map(row).map(({ id, name, text }) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border px-6 py-3 max-sm:px-4 last:border-b-0">
              <div className="grid min-w-0 flex-1 basis-72 gap-0.5">{text}</div>
              <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
                <Button asChild variant="secondary" size="sm" className="max-sm:h-11 max-sm:flex-1">
                  {role === 'SUPER_ADMIN' ? (
                    <Link to="/admin/company-knowledge#upload" aria-label={`Upload a document: ${name}`}>Upload a document</Link>
                  ) : (
                    <Link to={url === UNSOURCED_TICKETS ? `/help/from-ticket/${id}` : `/help/new?title=${encodeURIComponent(name)}`} aria-label={`Write an article: ${name}`}>Write an article</Link>
                  )}
                </Button>
                {role !== 'AGENT' && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="max-sm:h-11 max-sm:flex-1"
                    aria-label={`Dismiss: ${name}`}
                    disabled={busy}
                    onClick={() => void setDismissed(id, true)}
                  >
                    Dismiss
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
        <Pagination page={list.page} pageSize={list.pageSize} total={list.total} busy={list.refreshing} onPageChange={list.setPage} label={`${title}, pages`} />
      </RefreshSurface>
    )
  }
  return (
    <section aria-labelledby={heading} className="border-b border-border last:border-b-0">
      <h3 id={heading} className="m-0 px-6 pt-5 pb-2 text-body font-semibold max-sm:px-4">{title}</h3>
      {content()}
    </section>
  )
}
