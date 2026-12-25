import { useCallback, useState } from 'react'
import { History } from 'lucide-react'
import { TableCard, TableCardToolbar } from '@/components/patterns/TableCard'
import { DateRangeFilter } from '@/components/patterns/DateRangeFilter'
import { EmptyState } from '@/components/patterns/EmptyState'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowHeader } from '@/components/ui/table'
import { MyExports } from '@/components/DataExports'
import { NativeSelect } from '@/components/ui/native-select'
import { PageHeader } from '@/components/patterns/PageHeader'
import { StartExportButton } from '@/components/MyDataPanel'
import { Link, useSearchParams } from 'react-router-dom'
import { Pagination } from '@/components/patterns/Pagination'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { useResource } from '@/hooks/useResource'
import api from '@/services/api'
import { formatDate } from '@/types/ticketPresentation'

const labels: Record<string, string> = {
  PRIMARY_AGENT: 'Agent',
  FORMER_AGENT: 'Earlier agent',
  FORMER_SUBTASK_AGENT: 'Earlier agent of a subtask',
  ENDED_WORK: 'Ended the work',
  CLOSED_WORK: 'Closed it',
  REOPENED_WORK: 'Reopened it',
  COMPLETED_SUBTASK: 'Completed a subtask',
}
const outcomeTones: Record<string, 'success' | 'danger' | 'neutral'> = {
  RESOLVED: 'success',
  DECLINED: 'danger',
}
const sentence = (value: string) => value[0].toUpperCase() + value.slice(1).toLowerCase().replaceAll('_', ' ')
const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0]}`
type HistoryPage = {
  items: {
    kind: 'CYCLE' | 'SUBTASK'
    id: number
    ticketId: number
    cycleId: number
    sequenceNumber: number
    cycleType: string
    outcome: string | null
    activityAt: string
    contributions: string[]
    subtaskTitle: string | null
    subtaskStatus: string | null
    canOpenTicket: boolean
  }[]
  page: number
  pageSize: number
  total: number
}
export function WorkHistoryPage() {
  const [exported, setExported] = useState(0)
  const [params, setParams] = useSearchParams()
  const requestedPage = Number(params.get('page') ?? 1)
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const contribution = params.get('contribution') ?? ''
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  const setFilter = (name: string, value: string) => setParams(previous => {
    const next = new URLSearchParams(previous)
    if (value) next.set(name, value)
    else next.delete(name)
    next.delete('page')
    return next
  })
  const setPage = (value: number) => setParams(previous => {
    const next = new URLSearchParams(previous)
    if (value === 1) next.delete('page')
    else next.set('page', String(value))
    return next
  })
  const history = useResource(
    useCallback(
      async (signal: AbortSignal) =>
        (
          await api.get<HistoryPage>('/my-work-history', {
            signal,
            params: {
              page,
              pageSize: 25,
              contribution: contribution || undefined,
              from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
              to: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
            },
          })
        ).data,
      [page, contribution, from, to],
    ),
  )
  const filtered = !!(contribution || from || to)
  return (
    <section className="ticket-workspace grid gap-6">
      <PageHeader
        title="Work history"
        description="Work you finished. It doesn’t give access to the tickets. The export holds all of it, whatever the filters."
        actions={<StartExportButton kind="MY_WORK" label="Export my work" onStarted={() => setExported((value) => value + 1)} />}
      />
      <MyExports kinds={['MY_WORK']} refreshKey={exported} title="Your exports" />
      <TableCard>
        <TableCardToolbar className="history-filters">
          <NativeSelect wrapperClassName="w-[200px]" aria-label="Your role" value={contribution} onChange={(event) => setFilter('contribution', event.target.value)}>
            <option value="">All roles</option>
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </NativeSelect>
          <DateRangeFilter
            label="Filter by date"
            from={from}
            to={to}
            onFrom={(value) => setFilter('from', value)}
            onTo={(value) => setFilter('to', value)}
            onClear={() =>
              setParams((previous) => {
                const next = new URLSearchParams(previous)
                for (const name of ['from', 'to', 'page']) next.delete(name)
                return next
              })
            }
          />
        </TableCardToolbar>
        {history.loading && !history.data ? (
          <LoadingState label="Loading work history..." />
        ) : history.error ? (
          <ErrorState error={history.error} onRetry={history.reload} message="We could not load your work history." />
        ) : !history.data?.items.length ? (
          <EmptyState
            icon={History}
            title={filtered ? 'Nothing matches these filters' : 'No finished work yet'}
            description={filtered ? 'Try another role or date.' : 'Work you finish appears here.'}
          />
        ) : (
          <Table label="Historical work" className="phone-rows max-sm:[--phone-row-end:104px] sm:min-w-[680px]">
            <TableHeader>
              <tr>
                <TableHead scope="col">Ticket</TableHead>
                <TableHead scope="col">Your role</TableHead>
                <TableHead scope="col">Result</TableHead>
                <TableHead scope="col">Date</TableHead>
                <TableHead scope="col"><span className="sr-only">Actions</span></TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {history.data.items.map((row) => (
                <TableRow key={`${row.kind}-${row.id}`} className="history-row">
                  <TableRowHeader>
                    <span className="block font-medium">Ticket #{row.ticketId}</span>
                    <span className="text-caption text-muted-foreground [overflow-wrap:anywhere]">
                      {row.kind === 'SUBTASK'
                        ? `Subtask: ${row.subtaskTitle}`
                        : row.sequenceNumber === 1
                          ? 'Original'
                          : `Reopened, ${ordinal(row.sequenceNumber)} time worked on`}
                    </span>
                  </TableRowHeader>
                  <TableCell data-cell="line">{sentence(row.contributions.map((item) => labels[item]).join(', '))}</TableCell>
                  <TableCell>
                    {row.kind === 'SUBTASK' ? (
                      <Badge tone="success">Completed</Badge>
                    ) : (
                      <Badge tone={outcomeTones[row.outcome ?? ''] ?? 'neutral'}>{row.outcome ? sentence(row.outcome) : 'Ongoing'}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(row.activityAt)}</TableCell>
                  <TableCell data-cell="menu" className="text-right whitespace-nowrap max-sm:!top-3 max-sm:!right-4">
                    {row.canOpenTicket ? (
                      <Link className="font-medium text-primary" to={`/work/tickets/${row.ticketId}`} state={{ workOrigin: 'history' }}>
                        Open<span className="sr-only"> ticket #{row.ticketId}</span>
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">Record only</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {history.data && <Pagination page={history.data.page} pageSize={history.data.pageSize} total={history.data.total} busy={history.loading} onPageChange={setPage} label="History pages" />}
      </TableCard>
    </section>
  )
}
