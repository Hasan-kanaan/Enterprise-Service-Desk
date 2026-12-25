import { useAppSelector } from '@/hooks/storeHooks'
import { assigneeText, helpingText, requesterStatus } from '@/lib/ticket-assignee'
import { SlaBadge } from './SlaBadge'
import { EmptyState as PatternEmptyState } from '@/components/patterns/EmptyState'
import { ExpectedTimeLine } from './ExpectedTime'
import { RatingStars } from '@/components/TicketRatingPanel'
import { SkeletonState, type SkeletonVariant } from './Skeleton'
import { AlertCircle, Hourglass } from 'lucide-react'
import { useResource } from '@/hooks/useResource'
import { getFeatures } from '@/services/settings.service'
import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { WorkOrigin } from '@/types/workNavigation'
import { getApiStatus, getApiErrorMessage } from '@/services/api'
import type { TicketStatus, TicketSummary, NamedOption } from '@/types/tickets'
import { formatDate, statusLabels } from '@/types/ticketPresentation'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info'
const statusTones: Record<TicketStatus, Tone> = {
  PENDING_APPROVAL: 'warning',
  NEW: 'info',
  ASSIGNED: 'info',
  IN_PROGRESS: 'info',
  WAITING_FOR_EMPLOYEE: 'warning',
  BLOCKED: 'warning',
  RESOLVED: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'neutral',
  DECLINED: 'danger',
}
const priorityTones: Record<string, Tone> = { CRITICAL: 'danger', HIGH: 'warning', MEDIUM: 'neutral', LOW: 'neutral' }

/** Priority as a badge (spec rule 7): "High", read as "High priority". */
export function PriorityBadge({ priority }: { priority: string }) {
  const label = priority.charAt(0) + priority.slice(1).toLowerCase()
  return (
    <Badge tone={priorityTones[priority] ?? 'neutral'} className="priority-badge">
      {label}<span className="sr-only"> priority</span>
    </Badge>
  )
}

/** "No activity in 3+ days": on time, maybe, but nobody has touched it. */
export function StaleBadge() {
  const features = useResource(getFeatures)
  const days = features.data?.staleTicketDays
  return (
    <Badge className="stale-badge" title="Nobody has posted, changed or worked on this ticket recently">
      <Hourglass aria-hidden="true" />
      {days ? `No activity in ${days}+ day${days === 1 ? '' : 's'}` : 'No recent activity'}
    </Badge>
  )
}

export function StatusBadge({
  status,
  requester = false,
}: {
  status: TicketStatus
  requester?: boolean
}) {
  return (
    <Badge tone={statusTones[status]} className={`status-badge status-${status.toLowerCase()}`}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {requester && status === 'WAITING_FOR_EMPLOYEE'
        ? 'Waiting for you'
        : statusLabels[status]}
    </Badge>
  )
}
export function LoadingState({ label = 'Loading tickets...', variant = 'list' }: { label?: string; variant?: SkeletonVariant }) {
  return <SkeletonState label={label} variant={variant} />
}
export function ErrorState({
  error,
  onRetry,
  message = 'We could not load this information.',
  resourceName = 'ticket',
  title,
}: {
  error: unknown
  onRetry?: () => void
  message?: string
  resourceName?: string
  /** When the error replaces the whole page: its main heading. */
  title?: string
}) {
  const status = getApiStatus(error)
  const text =
    status === 404
      ? `This ${resourceName} could not be found or is no longer available to you.`
      : status === 403
        ? 'You do not have access to this information.'
        : status === 409
          ? `This ${resourceName} changed. Reload the latest information before trying again.`
          : getApiErrorMessage(error, message)
  return (
    <div className="error-state" role="alert">
      <AlertCircle size={20} />
      <div>
        {title && <h1 className="error-state-title">{title}</h1>}
        <p>{text}</p>
        {onRetry && (
          <Button variant="link" onClick={onRetry}>
            {status === 409 ? `Reload ${resourceName}` : 'Try again'}
          </Button>
        )}
      </div>
    </div>
  )
}
/** The shared empty state (icon tile, title, one muted line); children are the line or an action. */
export function EmptyState({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return <PatternEmptyState title={title} description={children} />
}
export function TicketRows({
  tickets,
  basePath = '/tickets',
  categories,
  origin,
  narrow = false,
}: {
  tickets: TicketSummary[]
  basePath?: string
  categories?: NamedOption[]
  origin?: WorkOrigin
  narrow?: boolean
}) {
  const work = basePath === '/work/tickets'
  const me = useAppSelector((state) => state.auth.user?.id)
  return (
    <div className="ticket-rows divide-y divide-border">
      {tickets.map((ticket) => (
        <Link
          key={ticket.id}
          to={`${basePath}/${ticket.id}`}
          state={origin ? { workOrigin: origin } : undefined}
          className="ticket-row group flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 py-3.5 text-foreground no-underline outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-sm:px-4"
        >
          <span className={cn('flex min-w-0 flex-1 basis-full items-start gap-3', !narrow && 'sm:basis-0')}>
            <span className="min-w-9 shrink-0 pt-px text-small text-subtle-foreground tabular-nums">#{ticket.id}</span>
            <span className="grid min-w-0 gap-0.5">
              <strong className="text-body font-medium [overflow-wrap:anywhere]">{ticket.title}</strong>
              <span className="text-small text-muted-foreground">
                {categories?.find((item) => item.id === ticket.categoryId)?.name ?? 'Category unavailable'} · Updated{' '}
                {formatDate(ticket.lastActivityAt ?? ticket.updatedAt)}
                {work && ` · ${assigneeText(ticket, me) ?? 'Nobody yet'}${helpingText(ticket)}`}
                {!work && ticket.handledTogether && ' · Handled together with another request'}
              </span>
              {basePath === '/tickets' && <ExpectedTimeLine sla={ticket.sla} status={ticket.status} />}
            </span>
          </span>
          <span className={cn('flex flex-wrap items-center gap-2 max-sm:pl-12', narrow && 'pl-12')}>
            {!narrow && <PriorityBadge priority={ticket.priority} />}
            {work && <SlaBadge sla={ticket.sla} />}
            {work && ticket.stale && !narrow && <StaleBadge />}
            {ticket.rating != null && <span className="ticket-row-rating"><RatingStars score={ticket.rating} size={14} /></span>}
            <StatusBadge status={work ? ticket.status : requesterStatus(ticket)} requester={basePath === '/tickets'} />
          </span>
        </Link>
      ))}
    </div>
  )
}
