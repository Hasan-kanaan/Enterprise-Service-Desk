import type { ReactNode } from 'react'
import { Inbox, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Spec empty state: 44px round icon tile, Body strong title, one muted line,
 * optional secondary button. `tone="success"` = the green "all caught up" tile.
 */
export function EmptyState({
  title,
  description,
  action,
  icon: Icon = Inbox,
  tone = 'neutral',
  titleAs: Title = 'h2',
  className,
}: {
  title: string
  description?: ReactNode
  action?: ReactNode
  icon?: LucideIcon
  tone?: 'neutral' | 'success'
  /** Heading level for the title: h2 by default (as before), h3 inside a titled card. */
  titleAs?: 'h1' | 'h2' | 'h3' | 'p'
  className?: string
}) {
  return (
    <div data-slot="empty-state" className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}>
      <span
        className={cn(
          'flex size-11 items-center justify-center rounded-full',
          tone === 'success' ? 'bg-success-soft text-success' : 'bg-surface-3 text-muted-foreground',
        )}
      >
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <div className="grid gap-1">
        <Title className="m-0 text-body font-medium text-foreground">{title}</Title>
        {description && <p className="m-0 text-small text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  )
}
