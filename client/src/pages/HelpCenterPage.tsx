import { Link } from 'react-router-dom'
import { BookOpen, Plus } from 'lucide-react'
import '@/help.css'
import { useAppSelector } from '@/hooks/storeHooks'
import { usePagedList, useDebouncedValue } from '@/hooks/usePagedList'
import { useListFilters } from '@/hooks/useListFilters'
import { useResource } from '@/hooks/useResource'
import { ListContinuation } from '@/components/ListContinuation'
import { RefreshSurface } from '@/components/RefreshSurface'
import { EmptyState, ErrorState, LoadingState } from '@/components/TicketUI'
import { getTicketOptions } from '@/services/tickets.service'
import {
  helpStatusLabels,
  helpfulShare,
  type HelpArticleStatus,
  type HelpArticleSummary,
} from '@/services/help.service'
import { formatDate } from '@/types/ticketPresentation'

const tabs: [HelpArticleStatus, string][] = [
  ['PUBLISHED', 'Published'],
  ['DRAFT', 'Drafts'],
  ['IN_REVIEW', 'In review'],
  ['ARCHIVED', 'Archived'],
]

export function HelpCenterPage() {
  const role = useAppSelector((state) => state.auth.user?.role) ?? 'EMPLOYEE'
  const support = role === 'AGENT' || role === 'MANAGER'
  const filters = useListFilters()
  const query = filters.get('search')
  const search = useDebouncedValue(query)
  const requested = filters.get('status') as HelpArticleStatus
  const status = support && tabs.some(([value]) => value === requested) ? requested : 'PUBLISHED'
  const articles = usePagedList<HelpArticleSummary>('/help/articles', {
    search: search || undefined,
    status: support ? status : undefined,
  })
  const options = useResource(getTicketOptions)
  const category = (id: number | null) =>
    id ? options.data?.categories.find((item) => item.id === id)?.name : undefined
  return (
    <RefreshSurface busy={articles.loading && !!articles.items.length}>
      <div className="help-center">
        <header className="page-heading">
          <div>
            <h1>Help center</h1>
            <p className="muted">
              {support
                ? 'Write, review and publish guides for employees.'
                : 'Guides for common questions. You might fix it without waiting for support.'}
            </p>
          </div>
          {support && (
            <Link className="button" to="/help/new">
              <Plus size={16} aria-hidden="true" /> New article
            </Link>
          )}
        </header>
        {support && (
          <nav className="queue-tabs" aria-label="Article status">
            {tabs.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={status === value ? 'active' : ''}
                aria-current={status === value ? 'page' : undefined}
                onClick={() => filters.set('status', value === 'PUBLISHED' ? '' : value)}
              >
                {label}
              </button>
            ))}
          </nav>
        )}
        <section className="panel">
          <div className="help-search">
            <label className="search-field">
              <input
                aria-label="Search help articles"
                value={query}
                maxLength={120}
                onChange={(event) => filters.set('search', event.target.value)}
                placeholder="Search guides"
              />
            </label>
          </div>
          {articles.loading && !articles.items.length ? (
            <LoadingState label="Loading articles..." />
          ) : articles.error && !articles.items.length ? (
            <ErrorState error={articles.error} onRetry={articles.reload} resourceName="article" />
          ) : articles.items.length ? (
            <ul className="help-list">
              {articles.items.map((article) => (
                <li key={article.id}>
                  <Link to={`/help/${article.id}`}>
                    <span>
                      <BookOpen size={16} aria-hidden="true" /> <strong>{article.title}</strong>
                      <br />
                      <span className="muted">
                        {[
                          category(article.categoryId),
                          article.author?.displayName,
                          `Updated ${formatDate(article.updatedAt)}`,
                          article.feedback && helpfulShare(article.feedback) !== null
                            ? `${helpfulShare(article.feedback)}% helpful`
                            : undefined,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {article.status && (
                      <span>
                        {article.live && article.status !== 'PUBLISHED' && (
                          <span className="help-badge live">Live</span>
                        )}{' '}
                        <span className="help-badge">{helpStatusLabels[article.status]}</span>
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title={query ? 'No matching articles' : 'No articles yet'}>
              <p>{query ? 'Try different words.' : support ? 'Write the first guide.' : 'Guides will appear here.'}</p>
            </EmptyState>
          )}
          <ListContinuation resource={articles} />
        </section>
      </div>
    </RefreshSurface>
  )
}
