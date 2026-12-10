import { SlaBadge } from './SlaBadge'
import { ExpectedTimeLine } from './ExpectedTime'
import { RatingStars } from '@/components/TicketRatingPanel'
import { SkeletonState, type SkeletonVariant } from './Skeleton'
import { AlertCircle, ArrowUpRight, Hourglass, Inbox } from 'lucide-react'
import { useResource } from '@/hooks/useResource'
import { getFeatures } from '@/services/settings.service'
import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { WorkOrigin } from '@/types/workNavigation'
import { getApiStatus, getApiErrorMessage } from '@/services/api'
import type { TicketStatus, TicketSummary, NamedOption } from '@/types/tickets'
import { formatDate, statusLabels } from '@/types/ticketPresentation'

/** "No activity in 3+ days": on time, maybe, but nobody has touched it. */
export function StaleBadge() {
  const features = useResource(getFeatures)
  const days = features.data?.staleTicketDays
  return (
    <span className="stale-badge" title="Nobody has posted, changed or worked on this ticket recently">
      <Hourglass size={13} aria-hidden="true" />
      {days ? `No activity in ${days}+ day${days === 1 ? '' : 's'}` : 'No recent activity'}
    </span>
  )
}

export function StatusBadge({ status, requester = false }: { status: TicketStatus; requester?: boolean }) {
  return (
    <span className={`status-badge status-${status.toLowerCase()}`}>
      <span aria-hidden="true" />
      {requester && status === 'WAITING_FOR_EMPLOYEE' ? 'Waiting for you' : statusLabels[status]}
    </span>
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
          <button className="text-button" onClick={onRetry}>
            {status === 409 ? `Reload ${resourceName}` : 'Try again'}
          </button>
        )}
      </div>
    </div>
  )
}
export function EmptyState({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <div className="empty-state">
      <Inbox size={24} aria-hidden="true" />
      <h2>{title}</h2>
      {children}
    </div>
  )
}
export function TicketRows({
  tickets,
  basePath = '/tickets',
  categories,
  origin,
  selection,
}: {
  tickets: TicketSummary[]
  basePath?: string
  categories?: NamedOption[]
  origin?: WorkOrigin
  /** Adds a checkbox to each row, for bulk actions. */
  selection?: { selected: ReadonlySet<number>; toggle: (id: number) => void }
}) {
  const row = (ticket: TicketSummary) => (
        <Link
          key={ticket.id}
          to={`${basePath}/${ticket.id}`}
          state={origin ? { workOrigin: origin } : undefined}
          className="ticket-row"
        >
          <div className="ticket-row-main">
            <span className="ticket-number">#{ticket.id}</span>
            <div>
              <h2>{ticket.title}</h2>
              <p>
                {categories?.find((item) => item.id === ticket.categoryId)
                  ?.name ?? 'Category unavailable'}{' '}
                <span aria-hidden="true">&#183;</span> Updated{' '}
                {formatDate(ticket.lastActivityAt ?? ticket.updatedAt)}{' '}
                <span aria-hidden="true">&#183;</span>{' '}
                {ticket.priority.toLowerCase()} priority
                {basePath === '/work/tickets' && (
                  <>
                    {' '}
                    &#183;{' '}
                    {ticket.isCurrentCollaborator
                      ? 'Collaborating'
                      : ticket.assignedAgentId
                        ? 'Primary agent assigned'
                        : ticket.assignedManagerId
                          ? 'Manager owned'
                          : 'Unclaimed'}
                  </>
                )}
              </p>
              {basePath === '/tickets' && (
                <ExpectedTimeLine sla={ticket.sla} status={ticket.status} />
              )}
            </div>
          </div>
          <div className="ticket-row-end">
            {basePath === '/work/tickets' && <SlaBadge sla={ticket.sla} />}
            {basePath === '/work/tickets' && ticket.stale && <StaleBadge />}
            {ticket.rating != null && (
              <span className="ticket-row-rating">
                <RatingStars score={ticket.rating} size={14} />
              </span>
            )}
            <StatusBadge status={ticket.status} requester={basePath === '/tickets'} />
            <ArrowUpRight size={18} aria-hidden="true" />
          </div>
        </Link>
  )
  return (
    <div className="ticket-rows">
      {tickets.map((ticket) =>
        selection ? (
          <div key={ticket.id} className={`ticket-row-selectable${selection.selected.has(ticket.id) ? ' selected' : ''}`}>
            <input
              type="checkbox"
              aria-label={`Select ticket #${ticket.id}`}
              checked={selection.selected.has(ticket.id)}
              onChange={() => selection.toggle(ticket.id)}
            />
            {row(ticket)}
          </div>
        ) : (
          row(ticket)
        ),
      )}
    </div>
  )
}
