import type { ComponentProps, ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

/**
 * Spec rule 4: every list sits in one card: (header) → toolbar → table header
 * (surface-2, overline) → rows → footer. Use the ui/table parts inside.
 */
export function TableCard({ className, ...props }: ComponentProps<'div'>) {
  return <Card data-slot="table-card" className={cn('overflow-hidden', className)} {...props} />
}

export function TableCardHeader({
  title,
  titleId,
  count,
  description,
  actions,
  className,
}: {
  title: ReactNode
  titleId?: string
  count?: number
  description?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <div
      data-slot="table-card-header"
      className={cn('flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border px-6 py-4 max-sm:px-4', className)}
    >
      <div className="grid min-w-0 gap-0.5">
        <div className="flex items-center gap-2">
          <h2 id={titleId} className="m-0 text-h2">{title}</h2>
          {count !== undefined && <Badge>{count}</Badge>}
        </div>
        {description && <p className="m-0 text-caption text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function TableCardToolbar({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="table-card-toolbar"
      className={cn('flex flex-wrap items-center gap-3 border-b border-border px-6 py-4 max-sm:px-4', className)}
      {...props}
    />
  )
}

export function TableCardFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="table-card-footer"
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-2 px-6 max-sm:px-4 py-3 text-caption text-muted-foreground',
        className,
      )}
      {...props}
    />
  )
}
