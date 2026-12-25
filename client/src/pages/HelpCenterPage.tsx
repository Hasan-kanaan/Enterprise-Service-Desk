import { useCallback } from 'react'
import { BookOpen, Plus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Pagination } from '@/components/patterns/Pagination'
import { EmptyState } from '@/components/patterns/EmptyState'
import { FilterTabs } from '@/components/patterns/FilterTabs'
import { PageHeader } from '@/components/patterns/PageHeader'
import { SearchInput } from '@/components/patterns/SearchInput'
import { TableCard, TableCardToolbar } from '@/components/patterns/TableCard'
import { ArticlesToWrite } from '@/components/ArticlesToWrite'
import { MissingArticles } from '@/components/MissingArticles'
import { RefreshSurface } from '@/components/RefreshSurface'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowHeader } from '@/components/ui/table'
import { useAppSelector } from '@/hooks/storeHooks'
import { useListFilters } from '@/hooks/useListFilters'
import { useNumberedList } from '@/hooks/useNumberedList'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { useResource } from '@/hooks/useResource'
import { getArticlesToWrite } from '@/services/articleRequests.service'
import { helpfulShare, type HelpArticleStatus, type HelpArticleSummary } from '@/services/help.service'
import { getTicketOptions } from '@/services/tickets.service'
import { formatDate } from '@/types/ticketPresentation'

const TABS = [['PUBLISHED', 'Published'], ['DRAFT', 'Drafts'], ['IN_REVIEW', 'In review'], ['ARCHIVED', 'Archived'], ['MISSING', 'Unanswered questions']] as const
const rowLink =
  'font-medium text-foreground no-underline outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset'

export function HelpCenterPage() {
  const role = useAppSelector((state) => state.auth.user?.role) ?? 'EMPLOYEE'
  const support = role === 'AGENT' || role === 'MANAGER'
  const admin = role === 'ADMIN' || role === 'SUPER_ADMIN'
  const filters = useListFilters()
  const query = filters.get('search')
  const search = useDebouncedValue(query)
  const requested = filters.get('status')
  const toWrite = useResource(useCallback((signal: AbortSignal) => (support ? getArticlesToWrite(signal) : Promise.resolve(null)), [support]))
  const waiting = toWrite.data?.items ?? []
  const writing = support && requested === 'TO_WRITE' && (toWrite.loading || waiting.length > 0)
  const tab = (support && TABS.find(([value]) => value === requested)?.[0]) || 'PUBLISHED'
  const missing = tab === 'MISSING'
  const status: HelpArticleStatus = tab === 'MISSING' ? 'PUBLISHED' : tab
  const articles = useNumberedList<HelpArticleSummary>(missing || writing ? null : '/help/articles', {
    search: search || undefined,
    status: support ? status : undefined,
  })
  const options = useResource(getTicketOptions)
  const category = (id: number | null) => (id && options.data?.categories.find((item) => item.id === id)?.name) || undefined
  const newArticle = (
    <Button asChild>
      <Link to="/help/new">
        <Plus aria-hidden="true" />
        New article
      </Link>
    </Button>
  )
  return (
    <RefreshSurface busy={articles.refreshing}>
      <div className="help-center grid gap-6">
        <PageHeader
          title="Help center"
          description={support ? 'Write, review and publish guides for employees.' : 'Guides for common questions.'}
          actions={support && newArticle}
        />
        <TableCard>
          {support && (
            <FilterTabs
              label="Article status"
              value={writing ? 'TO_WRITE' : tab}
              options={waiting.length ? [['TO_WRITE', `To write (${waiting.length})`] as const, ...TABS] : TABS}
              onChange={(value) => filters.set('status', value === 'PUBLISHED' ? '' : value)}
            />
          )}
          {writing ? (
            waiting.length ? <ArticlesToWrite items={waiting} onChanged={toWrite.reload} /> : <LoadingState label="Loading articles..." />
          ) : missing ? (
            <>
              <h2 className="sr-only">Unanswered questions</h2>
              <MissingArticles />
            </>
          ) : (
            <>
              <TableCardToolbar>
                <SearchInput
                  wrapperClassName="w-[320px] max-w-full"
                  aria-label="Search help articles"
                  value={query}
                  maxLength={120}
                  onChange={(event) => filters.set('search', event.target.value)}
                  placeholder="Search guides"
                />
              </TableCardToolbar>
              {articles.loading && !articles.items.length ? (
                <LoadingState label="Loading articles..." />
              ) : articles.error && !articles.items.length ? (
                <ErrorState error={articles.error} onRetry={articles.reload} resourceName="article" />
              ) : !articles.items.length ? (
                <EmptyState
                  icon={BookOpen}
                  title={query ? 'No matching articles' : 'No articles yet'}
                  description={
                    query
                      ? 'Try different words.'
                      : support
                        ? 'Write the first guide.'
                        : admin
                          ? 'Agents and managers write them. They appear here once published.'
                          : 'Guides will appear here.'
                  }
                  action={!query && support && newArticle}
                />
              ) : support ? (
                <Table label="Help articles" className="help-list sm:min-w-[720px]">
                  <TableHeader>
                    <tr>
                      {['Article', 'Category', 'Written by', 'Helpful', 'Updated'].map((name, index) => (
                        <TableHead key={name} scope="col" className={index > 0 && index < 4 ? 'max-sm:hidden' : undefined}>{name}</TableHead>
                      ))}
                    </tr>
                  </TableHeader>
                  <TableBody>
                    {articles.items.map((article) => {
                      const helpful = article.feedback ? helpfulShare(article.feedback) : null
                      return (
                        <TableRow key={article.id} className="relative">
                          <TableRowHeader>
                            <Link to={`/help/${article.id}`} className={rowLink}>{article.title}</Link>
                            {article.live && article.status !== 'PUBLISHED' && status !== 'PUBLISHED' && (
                              <Badge tone="success" className="ml-2">Older version is live</Badge>
                            )}
                          </TableRowHeader>
                          <TableCell className="max-sm:hidden">{category(article.categoryId) ?? '—'}</TableCell>
                          <TableCell className="max-sm:hidden">{article.author?.displayName ?? '—'}</TableCell>
                          <TableCell className="tabular-nums max-sm:hidden">{helpful === null ? '—' : `${helpful}%`}</TableCell>
                          <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(article.updatedAt)}</TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              ) : (
                <ul className="help-list m-0 list-none p-0">
                  {articles.items.map((article) => (
                    <li key={article.id} className="relative flex items-center gap-3 border-b border-border px-6 max-sm:px-4 py-3 last:border-b-0 hover:bg-surface-2">
                      <BookOpen className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      <span className="grid min-w-0 gap-0.5">
                        <Link to={`/help/${article.id}`} className={rowLink}>{article.title}</Link>
                        <span className="text-caption text-muted-foreground">
                          {[category(article.categoryId), `Updated ${formatDate(article.updatedAt)}`].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {articles.capped && articles.items.length > 0 && (
                <p className="m-0 border-t border-border px-6 py-3 text-caption text-muted-foreground max-sm:px-4" role="status">
                  Only the best matches are listed. Refine your search to narrow them down.
                </p>
              )}
              <Pagination page={articles.page} pageSize={articles.pageSize} total={articles.total} busy={articles.refreshing} onPageChange={articles.setPage} label="Article pages" />
            </>
          )}
        </TableCard>
      </div>
    </RefreshSurface>
  )
}
