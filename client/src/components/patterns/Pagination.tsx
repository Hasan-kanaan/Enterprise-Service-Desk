import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { pageItems } from '@/lib/pagination'

const numberFormat = new Intl.NumberFormat()

/**
 * Footer of a paged list: "21–40 of 312" on the left; ‹ 1 2 3 … 16 › on the
 * right. The current page is highlighted and marked aria-current. Nothing
 * renders for an empty list.
 */
export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  busy = false,
  label = 'Pages',
  className,
}: {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  /** A page is loading: the buttons wait. */
  busy?: boolean
  /** Name of the page navigation, when a screen has more than one list. */
  label?: string
  className?: string
}) {
  if (total <= 0) return null
  const last = Math.max(1, Math.ceil(total / pageSize))
  const current = Math.min(Math.max(1, page), last)
  const from = (current - 1) * pageSize + 1
  const to = Math.min(current * pageSize, total)
  return (
    <div
      data-slot="pagination"
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border bg-surface-2 px-6 max-sm:px-4 py-2',
        className,
      )}
    >
      <p className="m-0 text-caption text-muted-foreground tabular-nums" aria-live="polite">
        {numberFormat.format(from)}–{numberFormat.format(to)} of {numberFormat.format(total)}
      </p>
      {last > 1 && (
        <nav aria-label={label} className="flex flex-wrap items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-touch"
            aria-label="Previous page"
            title="Previous page"
            disabled={busy || current === 1}
            onClick={() => onPageChange(current - 1)}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          {pageItems(current, last).map((item, index) =>
            item === 'gap' ? (
              <span key={`gap-${index}`} aria-hidden="true" className="w-6 text-center text-small text-subtle-foreground">
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                aria-label={`Page ${item}`}
                aria-current={item === current ? 'page' : undefined}
                disabled={busy && item !== current}
                onClick={() => item !== current && onPageChange(item)}
                className={cn(
                  'relative inline-flex size-11 cursor-pointer items-center justify-center rounded-md bg-transparent text-small tabular-nums text-muted-foreground outline-none',
                  'before:absolute before:size-8 before:rounded-md before:content-[""] hover:before:bg-surface-3 focus-visible:before:ring-2 focus-visible:before:ring-ring disabled:cursor-wait',
                  item === current && 'font-semibold text-primary-foreground before:bg-primary hover:before:bg-primary',
                )}
              >
                <span className="relative">{item}</span>
              </button>
            ),
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-touch"
            aria-label="Next page"
            title="Next page"
            disabled={busy || current === last}
            onClick={() => onPageChange(current + 1)}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </nav>
      )}
    </div>
  )
}
