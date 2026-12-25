import { useCallback, useState } from 'react'
import { BookPlus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { AskForArticleDialog, ChooseWriterDialog } from '@/components/ArticleRequestDialogs'
import { DetailCard } from '@/components/patterns/DetailCard'
import { Button } from '@/components/ui/button'
import { useResource } from '@/hooks/useResource'
import { getTicketArticle, type ArticleRequest } from '@/services/articleRequests.service'

const articleLink = 'font-medium text-primary [overflow-wrap:anywhere]'

function progress(request: ArticleRequest) {
  const decider = request.decidedBy?.displayName ?? 'Someone'
  switch (request.stage) {
    case 'WRITING':
      return request.mine ? 'You’re writing an article from this ticket.' : `${request.writer?.displayName ?? 'Someone'} is writing an article from this ticket.`
    case 'NEEDS_PERSON':
      return 'The article from this ticket needs another person.'
    case 'IN_REVIEW':
      return 'A manager is reviewing the article from this ticket.'
    case 'PUBLISHED':
      return 'Published from this ticket.'
    case 'NOT_USEFUL':
      return `${decider} said an article isn’t useful:`
    case 'REJECTED':
      return `${decider} rejected the article:`
    case 'ARCHIVED':
      return 'The article from this ticket is archived.'
    case 'ENDED':
      return null
  }
}

export function TicketArticle({ ticketId, title, refreshKey, liveKey }: { ticketId: number; title: string; refreshKey: number; liveKey: number }) {
  const state = useResource(
    useCallback((signal: AbortSignal) => getTicketArticle(ticketId, signal), [ticketId]),
    refreshKey,
    liveKey,
  )
  const [open, setOpen] = useState<'ask' | 'choose' | null>(null)
  if (!state.data) return null
  const { request, article, canAsk, canWrite, canAssign } = state.data
  const text = article ? 'Written from this ticket.' : request ? progress(request) : null
  if (!text && !canWrite) return null
  const shown = article ?? request?.article
  const reload = () => {
    setOpen(null)
    state.reload()
  }
  const writing = request?.mine && request.article
  const actions = canWrite || canAsk || canAssign || writing
  return (
    <DetailCard title="Help article" titleId="ticket-article" tight className="ticket-article">
      <div className="grid gap-1.5 text-small">
        <p className="m-0 text-muted-foreground">{text ?? 'No article from this ticket yet.'}</p>
        {request?.reason && !article && <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{request.reason}</p>}
        {request?.stage === 'WRITING' && request.note && (
          <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{request.requestedBy?.displayName ?? 'A manager'} wrote: {request.note}</p>
        )}
        {shown && <Link to={writing ? `/help/from-ticket/${ticketId}` : `/help/${shown.id}`} className={articleLink}>{shown.title}</Link>}
      </div>
      {actions && (
        <div className="flex flex-wrap gap-2">
          {canWrite && (
            <Button asChild variant="secondary" size="sm" className="max-sm:min-h-11 max-sm:flex-1">
              <Link to={`/help/from-ticket/${ticketId}`}><BookPlus aria-hidden="true" />Create draft article</Link>
            </Button>
          )}
          {canAsk && (
            <Button variant="secondary" size="sm" className="max-sm:min-h-11 max-sm:flex-1" onClick={() => setOpen('ask')}>Ask for an article</Button>
          )}
          {canAssign && (
            <Button variant="secondary" size="sm" className="max-sm:min-h-11 max-sm:flex-1" onClick={() => setOpen('choose')}>Choose someone</Button>
          )}
          {writing && (
            <Button asChild variant="secondary" size="sm" className="max-sm:min-h-11 max-sm:flex-1">
              <Link to={`/help/from-ticket/${ticketId}`}>Keep writing</Link>
            </Button>
          )}
        </div>
      )}
      {open === 'ask' && (
        <AskForArticleDialog
          ticketId={ticketId}
          title={title}
          onClose={() => setOpen(null)}
          onReload={reload}
          onDone={(name) => {
            toast.success(`${name} is asked to write it`)
            reload()
          }}
        />
      )}
      {open === 'choose' && request && (
        <ChooseWriterDialog
          request={request}
          action="assign"
          onClose={() => setOpen(null)}
          onReload={reload}
          onDone={(name) => {
            toast.success(`${name} is asked to write it`)
            reload()
          }}
        />
      )}
    </DetailCard>
  )
}
