import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

export function DetailCard({
  title,
  titleId,
  count,
  actions,
  children,
  id,
  label,
  tight = false,
  className,
}: {
  title: ReactNode
  titleId?: string
  count?: number
  actions?: ReactNode
  children?: ReactNode
  id?: string
  label?: string
  tight?: boolean
  className?: string
}) {
  return (
    <Card id={id} role="region" aria-label={label} aria-labelledby={label ? undefined : titleId} className={cn('min-w-0 overflow-hidden', className)}>
      <div className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-5', tight ? 'px-5 max-sm:px-4' : 'px-6 max-sm:px-4')}>
        <div className="flex min-h-6 min-w-0 items-center gap-2">
          <h2 id={titleId} className="m-0 text-h2">{title}</h2>
          {count !== undefined && <Badge>{count}</Badge>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
      </div>
      <div className={cn('grid min-w-0 gap-4 pt-4 pb-6', tight ? 'px-5 max-sm:px-4' : 'px-6 max-sm:px-4')}>{children}</div>
    </Card>
  )
}

export function Facts({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn('m-0 grid gap-3', className)}>{children}</dl>
}

export function Fact({ label, children, action }: { label: string; children?: ReactNode; action?: ReactNode }) {
  const empty = children === null || children === undefined || children === ''
  return (
    <div className="grid grid-cols-[104px_minmax(0,1fr)] items-baseline gap-3">
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="m-0 flex min-w-0 items-baseline justify-between gap-2 text-small [overflow-wrap:anywhere]">
        <span className="min-w-0">{empty ? <span className="text-subtle-foreground">—</span> : children}</span>
        {action}
      </dd>
    </div>
  )
}

export function Disclosure({
  title,
  titleId,
  count,
  open,
  children,
  label,
  className,
  tight = false,
  flush = false,
  aside,
  onOpen,
}: {
  title: ReactNode
  titleId?: string
  count?: number
  open?: boolean
  children: ReactNode
  label?: string
  className?: string
  tight?: boolean
  flush?: boolean
  aside?: ReactNode
  onOpen?: () => void
}) {
  return (
    <details open={open} onToggle={(event) => event.currentTarget.open && onOpen?.()} aria-label={label} className={cn('group/disclosure min-w-0', className)}>
      <summary
        className={cn(
          'flex min-h-12 cursor-pointer list-none items-center gap-2 outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-sm:px-4 [&::-webkit-details-marker]:hidden',
          tight ? 'px-5' : 'px-6 max-sm:px-4',
        )}
      >
        <h2 id={titleId} className="m-0 text-h2">{title}</h2>
        {!!count && <Badge>{count}</Badge>}
        {aside && <span className="ml-auto text-caption text-muted-foreground">{aside}</span>}
        <ChevronRight className={cn('size-4 shrink-0 text-placeholder transition-transform group-open/disclosure:rotate-90', !aside && 'ml-auto')} aria-hidden="true" />
      </summary>
      <div className={cn('min-w-0', !flush && 'grid gap-3 pt-1 pb-5 max-sm:px-4', !flush && (tight ? 'px-5' : 'px-6'))}>{children}</div>
    </details>
  )
}
