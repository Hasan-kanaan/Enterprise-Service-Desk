import { ErrorState } from './TicketUI'
import { Button } from '@/components/ui/button'

export function ListContinuation({
  resource,
}: {
  resource: {
    loading: boolean
    loadingMore: boolean
    error?: unknown
    hasMore: boolean
    hasPreviousPage?: boolean
    capped?: boolean
    items: { id: number }[]
    loadMore: () => void
    retry: () => void
  }
}) {
  if (resource.loading || (resource.error && !resource.items.length) || (!resource.error && !resource.hasMore && !resource.hasPreviousPage))
    return null
  return (
    <div className="list-continuation flex flex-col items-center gap-3 border-t border-border bg-surface-2 px-6 max-sm:px-4 py-3" aria-busy={resource.loadingMore}>
      {!!resource.error && (
        <ErrorState error={resource.error} onRetry={resource.retry} />
      )}
      {resource.hasMore ? (
        <Button
          variant="secondary"
          disabled={resource.loadingMore}
          onClick={resource.loadMore}
        >
          {resource.loadingMore ? 'Loading more...' : 'Load more'}
        </Button>
      ) : (
        !resource.error &&
        resource.items.length > 0 && (
          <p className="quiet-note m-0 text-caption text-subtle-foreground" role="status">
            {resource.capped
              ? 'Only the best matches are listed. Refine your search to narrow them down.'
              : 'End of results'}
          </p>
        )
      )}
    </div>
  )
}
