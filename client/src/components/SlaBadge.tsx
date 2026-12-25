import type { SlaCurrent, SlaState } from '@/types/tickets'
import { formatDate } from '@/types/ticketPresentation'
import { Badge } from '@/components/ui/badge'

const labels: Partial<Record<SlaState, string>> = { OVERDUE: 'Overdue', DUE_SOON: 'Due soon' }

export function SlaBadge({ sla }: { sla?: SlaCurrent }) {
  const label = sla?.state && labels[sla.state]
  if (!label) return null
  const what = sla.target === 'FIRST_RESPONSE' ? 'First reply' : 'Resolution'
  return (
    <Badge tone={sla.state === 'OVERDUE' ? 'danger' : 'warning'} className="sla-badge" title={sla.dueAt ? `${what} due ${formatDate(sla.dueAt, true)}` : what}>
      {label}
    </Badge>
  )
}
