import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { DetailCard, Disclosure } from '@/components/patterns/DetailCard'
import { SUGGESTION_PAUSE_MS } from '@/components/HelpSuggestions'
import { StatusBadge } from '@/components/TicketUI'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { searchTextOf } from '@/lib/ticket-article'
import { HELP_SUGGESTION_MIN_CHARS, normalizeSuggestionText, searchPublishedArticles, suggestHelpArticles } from '@/services/help.service'
import type { ArticleRequest } from '@/services/articleRequests.service'
import type { TicketStatus } from '@/types/tickets'

export type ArticleSource = { id: number; title: string; description: string; status: TicketStatus; summary: string; request: ArticleRequest | null }

type Similar = { id: number; title: string; excerpt?: string }
const SIMILAR_LIMIT = 5

function useSimilarArticles(title: string, body: string) {
  const [found, setFound] = useState<Similar[]>([])
  const text = normalizeSuggestionText(searchTextOf(title, body))
  useEffect(() => {
    if (!text) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const search: Promise<Similar[]> =
        text.length < HELP_SUGGESTION_MIN_CHARS
          ? searchPublishedArticles(text, controller.signal)
          : suggestHelpArticles(text, controller.signal).then(({ articles }) => articles)
      search
        .then((articles) => setFound(articles.slice(0, SIMILAR_LIMIT)))
        .catch(() => undefined)
    }, SUGGESTION_PAUSE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [text])
  return text ? found : []
}

export function ArticleTicketPanel({
  source,
  title,
  body,
  exceptId,
  busy,
  ownText,
  onImprove,
}: {
  source: ArticleSource
  title: string
  body: string
  exceptId: number | null
  busy: boolean
  ownText: string | null
  onImprove: (article: Similar) => void
}) {
  const similar = useSimilarArticles(title, body).filter(({ id }) => id !== exceptId)
  const { request } = source
  return (
    <aside aria-label="From the ticket" className="grid min-w-0 gap-5">
      <DetailCard title="Similar articles" titleId="similar-articles" tight>
        {similar.length ? (
          <ul className="m-0 grid list-none gap-4 p-0">
            {similar.map((article) => (
              <li key={article.id} className="grid justify-items-start gap-1.5 text-small">
                <Link to={`/help/${article.id}`} target="_blank" rel="noopener" className="font-medium text-primary [overflow-wrap:anywhere]">
                  {article.title}
                  <span className="sr-only"> (opens in a new tab)</span>
                </Link>
                {article.excerpt && <span className="text-caption text-muted-foreground [overflow-wrap:anywhere]">{article.excerpt}</span>}
                <Button type="button" variant="secondary" size="sm" className="max-sm:min-h-11" disabled={busy} aria-label={`Improve this one instead: ${article.title}`} onClick={() => onImprove(article)}>
                  Improve this one instead
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-small text-muted-foreground">No published article looks like this one.</p>
        )}
      </DetailCard>
      <DetailCard
        title={<Link to={`/work/tickets/${source.id}`} className="text-foreground">Ticket #{source.id}</Link>}
        label={`Ticket #${source.id}`}
        actions={<StatusBadge status={source.status} />}
        tight
      >
        <dl className="m-0 grid gap-3 text-small [&_dd]:m-0 [&_dd]:whitespace-pre-wrap [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-caption [&_dt]:text-muted-foreground">
          {request?.note && <div><dt>Note from {request.requestedBy?.displayName ?? 'a manager'}</dt><dd>{request.note}</dd></div>}
          <div><dt>Title</dt><dd>{source.title}</dd></div>
          <div><dt>Description</dt><dd>{source.description || '—'}</dd></div>
          <div><dt>How it was resolved</dt><dd>{source.summary || '—'}</dd></div>
        </dl>
      </DetailCard>
      {ownText && (
        <Card className="min-w-0 overflow-hidden">
          <Disclosure title="Your own text" tight>
            <p className="m-0 text-small whitespace-pre-wrap [overflow-wrap:anywhere]">{ownText}</p>
          </Disclosure>
        </Card>
      )}
    </aside>
  )
}
