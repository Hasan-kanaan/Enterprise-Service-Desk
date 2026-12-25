import { useCallback, useState } from 'react'
import { Download } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AiTab } from '@/components/analytics/AiTab'
import { BreakdownTab, OverviewTab, QualityTab, TeamsTab } from '@/components/analytics/AnalyticsTabs'
import { FilterTabs } from '@/components/patterns/FilterTabs'
import { Notice } from '@/components/patterns/Notice'
import { PageHeader } from '@/components/patterns/PageHeader'
import { SegmentedControl } from '@/components/patterns/SegmentedControl'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { Button } from '@/components/ui/button'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { aiTables, analyticsCsv, everyTable, type AnalyticsTable } from '@/lib/analytics-tables'
import { getAiAnalytics, getAnalytics } from '@/services/analytics.service'
import { getApiErrorMessage } from '@/services/api'
import { getUnansweredQuestions } from '@/services/help.service'

const PERIODS = [['7', '7 days'], ['30', '30 days'], ['90', '90 days']] as const
const TABS = [['overview', 'Overview'], ['breakdown', 'Breakdown'], ['quality', 'Quality'], ['teams', 'Teams'], ['ai', 'AI']] as const
const CONTENT = { overview: OverviewTab, breakdown: BreakdownTab, quality: QualityTab, teams: TeamsTab }
const period = (timeZone: string) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone })

function saveCsv(tables: AnalyticsTable[], name: string) {
  const url = URL.createObjectURL(new Blob([analyticsCsv(tables)], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function AnalyticsPage() {
  const manager = useAppSelector((state) => state.auth.user?.role) === 'MANAGER'
  const [params, setParams] = useSearchParams()
  const [downloading, setDownloading] = useState(false)
  const days = PERIODS.find(([value]) => value === params.get('days'))?.[0] ?? '30'
  const tab = manager ? (TABS.find(([value]) => value === params.get('tab'))?.[0] ?? 'overview') : 'ai'
  const set = (name: string, value: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      next.set(name, value)
      next.delete('page')
      next.delete('ticketPage')
      return next
    })
  const tickets = useResource(
    useCallback((signal: AbortSignal) => (manager ? getAnalytics(days, signal) : Promise.resolve(null)), [days, manager]),
  )
  const ai = useResource(
    useCallback((signal: AbortSignal) => getAiAnalytics(days, signal), [days]),
  )
  const shown = tab === 'ai' ? ai : tickets
  const range = shown.data?.range
  const Content = tab === 'ai' ? null : CONTENT[tab]
  const ready = !!ai.data && (!manager || !!tickets.data)
  const download = async () => {
    if (!ai.data) return
    setDownloading(true)
    try {
      const unanswered = await getUnansweredQuestions(days)
      saveCsv(
        [...(tickets.data ? everyTable(tickets.data) : []), ...aiTables(ai.data, unanswered)],
        `${manager ? 'service' : 'ai'}-analytics-${days}-days.csv`,
      )
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The CSV could not be made'))
    } finally {
      setDownloading(false)
    }
  }
  return (
    <div className="ticket-workspace analytics-page grid gap-6">
      <PageHeader
        title={manager ? 'Service analytics' : 'AI analytics'}
        description={
          range
            ? `${period(range.timezone).formatRange(new Date(range.from), new Date(range.to))}, in ${range.timezone.split('/').at(-1)!.replaceAll('_', ' ')} time`
            : 'The whole company, without anyone’s personal numbers.'
        }
        actions={
          <>
            <SegmentedControl label="Activity period" className="max-sm:w-full" value={days} options={PERIODS} onChange={(value) => set('days', value)} />
            {ready && (
              <Button variant="secondary" disabled={downloading} onClick={() => void download()}>
                <Download aria-hidden="true" />
                Download CSV
              </Button>
            )}
          </>
        }
      />
      {manager && <FilterTabs label="Analytics sections" className="px-0 max-sm:px-0" value={tab} options={TABS} onChange={(value) => set('tab', value)} />}
      {shown.loading && !shown.data ? (
        <LoadingState label={manager ? 'Loading service analytics...' : 'Loading AI analytics...'} />
      ) : shown.error || !shown.data ? (
        <ErrorState error={shown.error} onRetry={shown.reload} />
      ) : (
        <div className="grid min-w-0 gap-5">
          {Content
            ? tickets.data && (
                <>
                  {!tickets.data.period.created && (
                    <Notice>No tickets were created in this period. Open tickets and other activity still show.</Notice>
                  )}
                  <Content data={tickets.data} />
                </>
              )
            : ai.data && <AiTab data={ai.data} days={days} />}
        </div>
      )}
    </div>
  )
}
