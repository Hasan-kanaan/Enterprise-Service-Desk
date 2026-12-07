import { Eye, PenLine } from 'lucide-react'
import type { TicketViewer } from '@/services/tickets.socket'

function list(names: string[]) {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** "Sara is viewing · Omar is typing a reply" for colleagues on the ticket. */
export function TicketPresenceBar({ viewers }: { viewers: TicketViewer[] }) {
  if (!viewers.length) return null
  const typing = viewers.filter((viewer) => viewer.typing).map((v) => v.displayName)
  const viewing = viewers.filter((viewer) => !viewer.typing).map((v) => v.displayName)
  return (
    <p className="ticket-presence" role="status" aria-live="polite">
      {viewing.length > 0 && (
        <span>
          <Eye size={14} aria-hidden="true" /> {list(viewing)}{' '}
          {viewing.length === 1 ? 'is' : 'are'} viewing
        </span>
      )}
      {typing.length > 0 && (
        <span className="ticket-presence-typing">
          <PenLine size={14} aria-hidden="true" /> {list(typing)}{' '}
          {typing.length === 1 ? 'is' : 'are'} typing a reply
        </span>
      )}
    </p>
  )
}
