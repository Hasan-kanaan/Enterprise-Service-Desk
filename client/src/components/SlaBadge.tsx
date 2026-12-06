import type { SlaCurrent, TicketPriority } from '@/types/tickets'
import { formatDate } from '@/types/ticketPresentation'

const labels = {
  OVERDUE: 'Overdue',
  DUE_SOON: 'Due soon',
  ON_TRACK: 'On track',
  PAUSED: 'Paused',
  MET: 'Met',
  MISSED: 'Missed',
} as const

/** "Overdue" / "Due soon" on support queues; quiet when on track. */
export function SlaBadge({ sla, quiet = true }: { sla?: SlaCurrent; quiet?: boolean }) {
  if (!sla?.state) return null
  if (quiet && !['OVERDUE', 'DUE_SOON'].includes(sla.state)) return null
  const what = sla.target === 'FIRST_RESPONSE' ? 'First response' : 'Resolution'
  return (
    <span
      className={`sla-badge sla-${sla.state.toLowerCase().replace('_', '-')}`}
      title={sla.dueAt ? `${what} due ${formatDate(sla.dueAt, true)}` : what}
    >
      {labels[sla.state]}
    </span>
  )
}

export function PriorityLabel({ priority }: { priority: TicketPriority }) {
  return (
    <span className={`priority-label priority-${priority.toLowerCase()}`}>
      {priority[0] + priority.slice(1).toLowerCase()}
    </span>
  )
}
