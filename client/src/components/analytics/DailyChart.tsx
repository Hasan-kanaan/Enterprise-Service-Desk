import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { dailyTable } from '@/lib/analytics-tables'
import type { AnalyticsResponse } from '@/types/analytics'
import { AnalyticsCard, AnalyticsRows } from './AnalyticsParts'

const dayLabel = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })

export function DailyChart({ data }: { data: AnalyticsResponse }) {
  const [table, setTable] = useState(false)
  const { trend } = data
  const most = Math.max(0, ...trend.map((day) => day.created))
  const top = Math.max(2, most % 2 ? most + 1 : most)
  const peak = trend.findIndex((day) => day.created === most)
  const every = Math.max(1, Math.ceil(trend.length / 6))
  return (
    <AnalyticsCard title="Tickets created per day">
      {table ? (
        <div className="max-h-96 overflow-y-auto"><AnalyticsRows table={dailyTable(data)} /></div>
      ) : (
        <div
          role="img"
          aria-label={`Tickets created each day for ${trend.length} days. ${most ? `The most was ${most} on ${dayLabel(trend[peak].date)}.` : 'None were created.'} The table holds every number.`}
          className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 px-6 max-sm:px-4 pt-8"
        >
          <div className="flex h-36 flex-col justify-between text-right text-caption text-muted-foreground tabular-nums">
            {[top, top / 2, 0].map((value) => <span key={value} className="h-0 -translate-y-2">{value.toLocaleString()}</span>)}
          </div>
          <div className="relative h-36">
            {[0, 50, 100].map((at) => <span key={at} className="absolute inset-x-0 border-t border-border" style={{ top: `${at}%` }} />)}
            <div className="absolute inset-0 flex items-end">
              {trend.map((day, index) => (
                <div key={day.date} title={`${dayLabel(day.date)}: ${day.created} created`} className="group flex h-full min-w-0 flex-1 items-end justify-center hover:bg-surface-3/50">
                  <span
                    className="relative w-3/5 max-w-6 rounded-t-sm bg-primary"
                    style={{ height: `${(day.created / top) * 100}%`, minHeight: day.created ? 2 : 0 }}
                  >
                    {index === peak && most > 0 && (
                      <span className="absolute bottom-full left-1/2 -translate-x-1/2 pb-1 text-caption font-medium">{most.toLocaleString()}</span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div className="col-start-2 flex pt-2 text-caption text-muted-foreground">
            {trend.map((day, index) => (
              <span key={day.date} className="min-w-0 flex-1 text-center whitespace-nowrap">
                {index % every === 0 && index + every / 2 < trend.length + 1 ? <span className="inline-flex w-0 justify-center">{dayLabel(day.date)}</span> : null}
              </span>
            ))}
          </div>
        </div>
      )}
      <div className="px-6 max-sm:px-4 py-4">
        <Button type="button" variant="link" aria-expanded={table} onClick={() => setTable(!table)}>
          {table ? 'Show as a chart' : 'Show as a table'}
        </Button>
      </div>
    </AnalyticsCard>
  )
}
