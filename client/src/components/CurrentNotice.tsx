import { Button } from '@/components/ui/button'
import { formatDate } from '@/types/ticketPresentation'
import type { TicketDetail } from '@/types/tickets'
import { Notice } from './patterns/Notice'

export function CurrentNotice({ ticket, viewer }: { ticket: TicketDetail; viewer: 'support' | 'requester' | 'follower' }) {
  const notice = ticket.currentNotice
  const waiting = ticket.status === 'WAITING_FOR_EMPLOYEE'
  if (!waiting && ticket.status !== 'BLOCKED') return null
  if (!notice && !(waiting && viewer === 'requester')) return null
  const mine = waiting && viewer === 'requester'
  const title = mine
    ? 'Support is waiting for your reply.'
    : waiting
      ? `Waiting for ${viewer === 'support' ? (ticket.requester?.displayName ?? 'the employee') : 'the requester'} to reply.`
      : viewer === 'support'
        ? 'This ticket is blocked.'
        : 'Support can’t continue yet.'
  return (
    <Notice
      tone="warning"
      role="status"
      title={title}
      className="current-notice"
      action={mine && <Button asChild size="sm" className="max-sm:min-h-11"><a href="#ticket-conversation">Go to conversation</a></Button>}
    >
      {notice?.text && <p className="current-notice-text m-0 whitespace-pre-wrap">{notice.text}</p>}
      {notice && (
        <p className="m-0 mt-1 text-caption text-muted-foreground">
          {notice.by ? `${notice.by.displayName}, since` : 'Since'} {formatDate(notice.since, true)}
        </p>
      )}
      {mine && (
        <p className="m-0 mt-1">
          {ticket.waitingCloseAt
            ? `If we don’t hear back by ${formatDate(ticket.waitingCloseAt, true)}, this ticket will close automatically.`
            : 'Work continues when you answer.'}
        </p>
      )}
    </Notice>
  )
}
