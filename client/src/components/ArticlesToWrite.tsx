import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { ActionMenu, ActionMenuItem } from '@/components/ActionMenu'
import { ChooseWriterDialog, NotUsefulDialog } from '@/components/ArticleRequestDialogs'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { ArticleRequest } from '@/services/articleRequests.service'
import { formatDate } from '@/types/ticketPresentation'

type Open = { kind: 'assign' | 'pass-on' | 'not-useful'; request: ArticleRequest }

export function ArticlesToWrite({ items, onChanged }: { items: ArticleRequest[]; onChanged: () => void }) {
  const [open, setOpen] = useState<Open | null>(null)
  const close = () => setOpen(null)
  const done = (text: string) => {
    toast.success(text)
    close()
    onChanged()
  }
  const reload = () => {
    close()
    onChanged()
  }
  return (
    <>
      <ul aria-label="Articles to write" className="articles-to-write m-0 list-none p-0">
        {items.map((request) => {
          const title = request.article?.title || request.ticketTitle
          const asked = request.requestedBy
            ? `Asked by ${request.requestedBy.displayName}, ${formatDate(request.createdAt)}`
            : `Started ${formatDate(request.createdAt)}`
          return (
            <li key={request.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border px-6 py-3 last:border-b-0 max-sm:px-4">
              <div className="grid min-w-0 flex-1 basis-72 gap-1">
                <span className="flex flex-wrap items-center gap-2 text-body font-medium [overflow-wrap:anywhere]">
                  {title}
                  {request.stage === 'NEEDS_PERSON' ? (
                    <Badge tone="warning">Needs another person</Badge>
                  ) : request.reviewNote ? (
                    <Badge tone="warning">Changes requested</Badge>
                  ) : (
                    request.article && <Badge>Draft</Badge>
                  )}
                </span>
                <span className="text-caption text-muted-foreground">
                  <Link to={`/work/tickets/${request.ticketId}`} className="text-primary underline">Ticket #{request.ticketId}</Link> · {asked}
                </span>
                {request.note && <span className="text-small whitespace-pre-wrap [overflow-wrap:anywhere]">{request.note}</span>}
              </div>
              <div className="flex items-center gap-2 max-sm:w-full">
                {request.stage === 'NEEDS_PERSON' ? (
                  <Button size="sm" variant="secondary" className="max-sm:h-11 max-sm:flex-1" aria-label={`Choose someone: ${title}`} onClick={() => setOpen({ kind: 'assign', request })}>
                    Choose someone
                  </Button>
                ) : (
                  <>
                    <Button asChild size="sm" variant="secondary" className="max-sm:h-11 max-sm:flex-1">
                      <Link to={`/help/from-ticket/${request.ticketId}`} aria-label={`Write it: ${title}`}>{request.article ? 'Keep writing' : 'Write it'}</Link>
                    </Button>
                    <ActionMenu label={`More for ${title}`} heading={title}>
                      <ActionMenuItem onClick={() => setOpen({ kind: 'pass-on', request })}>Pass it on</ActionMenuItem>
                      <ActionMenuItem onClick={() => setOpen({ kind: 'not-useful', request })}>Not useful</ActionMenuItem>
                    </ActionMenu>
                  </>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {open?.kind === 'not-useful' && (
        <NotUsefulDialog request={open.request} onClose={close} onReload={reload} onDone={(name) => done(name ? `${name} is told` : 'Marked as not useful')} />
      )}
      {open && open.kind !== 'not-useful' && (
        <ChooseWriterDialog
          request={open.request}
          action={open.kind}
          onClose={close}
          onReload={reload}
          onDone={(name) => done(open.kind === 'assign' ? `${name} is asked to write it` : `Passed on to ${name}`)}
        />
      )}
    </>
  )
}
