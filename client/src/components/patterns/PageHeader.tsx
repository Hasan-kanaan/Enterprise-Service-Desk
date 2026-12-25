import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Spec page header: H1 plus one short muted line (never a paragraph), actions
 * on the right, aligned to the bottom.
 */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode
  /** One line. Explanations belong in field hints, not here. */
  description?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <header data-slot="page-header" className={cn('flex flex-wrap items-end justify-between gap-x-6 gap-y-4', className)}>
      <div className="grid min-w-0 gap-1">
        <h1 className="m-0 text-h1 [overflow-wrap:anywhere]">{title}</h1>
        {description && <p className="m-0 text-body text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 has-[.primary-ticket-actions]:max-sm:w-full">{actions}</div>}
    </header>
  )
}
