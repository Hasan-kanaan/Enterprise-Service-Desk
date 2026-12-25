import api from '@/services/api'
import { useOlderPages, uniqueById } from '@/hooks/useOlderPages'
import type { TicketHistory as HistoryPage, WorkCycle } from '@/types/tickets'
import { ErrorState, StatusBadge } from './TicketUI'
import type { ReactNode } from 'react'
import { cycleLabel, declineCategoryLabels, formatDate } from '@/types/ticketPresentation'
import { Button } from '@/components/ui/button'
import { Fact, Facts } from './patterns/DetailCard'

const endings: Record<string, string> = { CANCELLED: 'Cancelled', DECLINED: 'Declined' }
const by = (person: { displayName: string } | null) => (person ? ` by ${person.displayName}` : '')

function closedText(cycle: WorkCycle) {
  switch (cycle.closeSource) {
    case 'AUTO_TIMEOUT':
      return 'Closed automatically'
    case 'NO_RESPONSE':
      return 'Closed with no reply from the requester'
    case 'DUPLICATE':
      return 'Merged into another request'
    default:
      return 'Closed'
  }
}

function Quote({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1">
      <span className="text-caption text-muted-foreground">{label}</span>
      <p className="m-0 text-small whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</p>
    </div>
  )
}

export function TicketHistory({
  history,
  renderWork,
}: {
  history: HistoryPage
  renderWork?: (cycle: WorkCycle) => ReactNode
}) {
  const pages = useOlderPages(history, (current, older) => ({
    ...current,
    hasMore: older.hasMore,
    nextCursor: older.nextCursor,
    cycles: uniqueById([...current.cycles, ...older.cycles]),
  }))
  const data = pages.data ?? history
  const loadOlder = () =>
    pages.load(
      async () =>
        (await api.get<HistoryPage>(`/tickets/${history.ticketId}/history`, { params: { cursor: data.nextCursor } })).data,
    )
  return (
    <>
      <ol className="cycle-list m-0 grid list-none divide-y divide-border p-0">
        {data.cycles.map((cycle) => (
          <li key={cycle.id} className="cycle-card grid min-w-0 gap-3 py-4 first:pt-1 last:pb-1">
            <div className="grid gap-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="m-0 text-label">
                  {cycleLabel(cycle)}
                  {cycle.isCurrent && !cycle.isEnded ? ', current work' : ''}
                </h3>
                {cycle.outcome && <StatusBadge status={cycle.outcome} />}
              </div>
              <p className="m-0 text-caption text-muted-foreground">
                Started {formatDate(cycle.startedAt, true)}{by(cycle.startedBy)}
                {cycle.isEnded && (
                  <>
                    {' · '}
                    {cycle.outcome === 'DECLINED' && cycle.declineSource === 'APPROVER'
                      ? 'Declined at approval'
                      : endings[cycle.outcome ?? ''] ?? 'Resolved'}{' '}
                    {formatDate(cycle.endedAt, true)}{by(cycle.endedBy)}
                  </>
                )}
                {cycle.closedAt && (
                  <> · {closedText(cycle)} {formatDate(cycle.closedAt, true)}{by(cycle.closedBy)}</>
                )}
              </p>
            </div>
            {cycle.startReason && <Quote label="Reason for reopening">{cycle.startReason}</Quote>}
            {cycle.startDisposition === 'RETURN_TO_INTAKE' && (
              <p className="m-0 text-caption text-muted-foreground">It had no team at that point, so it waited for a new one.</p>
            )}
            {cycle.resolutionSummary && <Quote label="What fixed it">{cycle.resolutionSummary}</Quote>}
            {cycle.outcome === 'DECLINED' && cycle.declineReason && (
              <Quote label={`Reason for declining${cycle.declineCategory ? ` (${declineCategoryLabels[cycle.declineCategory]})` : ''}`}>
                {cycle.declineReason}
              </Quote>
            )}
            <Facts className="gap-2">
              <Fact label="Team">{cycle.ownership.team?.name}</Fact>
              <Fact label="Agent">{cycle.ownership.agent?.displayName}</Fact>
            </Facts>
            {cycle.ownership.basis === 'RECORDED_AT_MIGRATION' && (
              <p className="m-0 text-caption text-muted-foreground">
                Recorded when this history was introduced. Earlier assignments aren’t available.
              </p>
            )}
            {renderWork?.(cycle)}
          </li>
        ))}
      </ol>
      {data.hasMore && (
        <Button variant="secondary" size="sm" className="justify-self-start" disabled={pages.loading} onClick={() => void loadOlder()}>
          {pages.loading ? 'Loading older history...' : 'Load older history'}
        </Button>
      )}
      {!!pages.error && <ErrorState error={pages.error} onRetry={() => void loadOlder()} />}
    </>
  )
}
