import { Eye, PenLine, Wrench } from 'lucide-react'
import type { TicketViewer } from '@/services/tickets.socket'

function list(names: string[]) {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * "Omar is typing a reply · Sara is working on it · Lina is viewing" for
 * colleagues on the ticket. Working means they may act on it; viewing means
 * they only read it.
 */
export function TicketPresenceBar({ viewers }: { viewers: TicketViewer[] }) {
  if (!viewers.length) return null
  const names = (match: (viewer: TicketViewer) => boolean) =>
    viewers.filter(match).map((viewer) => viewer.displayName)
  const typing = names((viewer) => viewer.typing)
  const working = names((viewer) => !viewer.typing && viewer.working)
  const viewing = names((viewer) => !viewer.typing && !viewer.working)
  const verb = (group: string[]) => (group.length === 1 ? 'is' : 'are')
  return (
    <p className="ticket-presence" role="status" aria-live="polite">
      {typing.length > 0 && (
        <span className="ticket-presence-typing">
          <PenLine size={14} aria-hidden="true" /> {list(typing)} {verb(typing)}{' '}
          typing a reply
        </span>
      )}
      {working.length > 0 && (
        <span>
          <Wrench size={14} aria-hidden="true" /> {list(working)}{' '}
          {verb(working)} working on it
        </span>
      )}
      {viewing.length > 0 && (
        <span>
          <Eye size={14} aria-hidden="true" /> {list(viewing)} {verb(viewing)}{' '}
          viewing
        </span>
      )}
    </p>
  )
}
