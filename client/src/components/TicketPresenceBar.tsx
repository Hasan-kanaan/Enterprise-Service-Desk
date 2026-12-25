import { Eye, PenLine, Wrench } from 'lucide-react'
import type { TicketViewer } from '@/services/tickets.socket'

function list(names: string[]) {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

const editingLabels: Record<string, string> = {
  title: 'the title',
  description: 'the description',
  category: 'the category',
  regions: 'the regions',
  departments: 'the departments',
  tags: 'the tags',
}

export function TicketPresenceBar({ viewers }: { viewers: TicketViewer[] }) {
  if (!viewers.length) return null
  const names = (match: (viewer: TicketViewer) => boolean) => viewers.filter(match).map((viewer) => viewer.displayName)
  const typing = names((viewer) => viewer.typing)
  const working = names((viewer) => !viewer.typing && !viewer.editing && viewer.working)
  const viewing = names((viewer) => !viewer.typing && !viewer.working)
  const editing = viewers.filter((viewer) => !viewer.typing && viewer.editing)
  const verb = (group: string[]) => (group.length === 1 ? 'is' : 'are')
  const line = 'inline-flex items-center gap-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0'
  return (
    <p className="ticket-presence m-0 flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground" role="status" aria-live="polite">
      {typing.length > 0 && (
        <span className={`${line} text-primary`}>
          <PenLine aria-hidden="true" /> {list(typing)} {verb(typing)} typing a reply
        </span>
      )}
      {editing.map((viewer) => (
        <span key={viewer.id} className={`${line} text-primary`}>
          <PenLine aria-hidden="true" /> {viewer.displayName} is editing {editingLabels[viewer.editing!] ?? 'an answer'}
        </span>
      ))}
      {working.length > 0 && (
        <span className={line}>
          <Wrench aria-hidden="true" /> {list(working)} {verb(working)} working on it
        </span>
      )}
      {viewing.length > 0 && (
        <span className={line}>
          <Eye aria-hidden="true" /> {list(viewing)} {verb(viewing)} viewing
        </span>
      )}
    </p>
  )
}
