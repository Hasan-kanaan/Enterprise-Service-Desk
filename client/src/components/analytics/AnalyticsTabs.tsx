import { useState } from 'react'
import { StatCard } from '@/components/patterns/StatCard'
import { RatingStars } from '@/components/TicketRatingPanel'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  ageCounts,
  articlesTable,
  declineCounts,
  groupTables,
  hours,
  ratingTables,
  share,
  specialtyTable,
  statusCounts,
  targetsTable,
  workloadTable,
} from '@/lib/analytics-tables'
import type { AnalyticsHelp, AnalyticsRatings, AnalyticsResponse } from '@/types/analytics'
import { AnalyticsCard, AnalyticsRows, AnalyticsTableCard, BarList, PairList } from './AnalyticsParts'
import { DailyChart } from './DailyChart'

type Props = { data: AnalyticsResponse }
const number = (value: number) => value.toLocaleString()
const NO_GROUPS = 'Nothing in this period, and nothing open now.'

export function OverviewTab({ data }: Props) {
  const { current, period, approvals } = data
  return (
    <>
      <div className="grid grid-cols-2 gap-3 max-md:[&>:last-child]:col-span-2 md:grid-cols-5">
        <StatCard label="Open now" value={number(current.open)} />
        <StatCard label="Created" value={number(period.created)} />
        <StatCard label="Resolved" value={number(period.resolved)} />
        <StatCard label="Closed" value={number(period.closed)} />
        <StatCard label="Declined" value={number(period.declined)} />
      </div>
      <DailyChart data={data} />
      <div className="grid gap-5 lg:grid-cols-3">
        <AnalyticsCard title="Open now, by status"><BarList rows={statusCounts(data)} /></AnalyticsCard>
        <AnalyticsCard title="Open now, by age" ><BarList rows={ageCounts(data)} /></AnalyticsCard>
        <AnalyticsCard title="Declined, by reason"><BarList rows={declineCounts(data)} /></AnalyticsCard>
      </div>
      <section aria-labelledby="analytics-approvals" className="grid gap-3">
        <h2 id="analytics-approvals" className="m-0 text-h2">Line manager approval</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard label="Waiting now" value={number(approvals.awaitingNow)} />
          <StatCard label="Approved" value={number(approvals.approved)} />
          <StatCard label="Declined" value={number(approvals.declined)} />
          <StatCard label="Median wait" value={approvals.medianWaitHours === null ? '—' : hours(approvals.medianWaitHours)} />
        </div>
        <p className="m-0 text-caption text-muted-foreground">
          Approval skipped: {number(approvals.skippedNoApprover)} because nobody could approve, {number(approvals.skippedByAdmin)} by an
          administrator. Moved in by support: {number(approvals.notRequestedMovedBySupport)}.
        </p>
      </section>
    </>
  )
}

export function BreakdownTab({ data }: Props) {
  const tables = groupTables(data)
  return (
    <>
      <AnalyticsTableCard table={tables.categories} empty={NO_GROUPS} />
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <div className="grid min-w-0 gap-5">
          <AnalyticsTableCard table={tables.tags} empty={NO_GROUPS} />
          <AnalyticsTableCard table={tables.departments} empty={NO_GROUPS} />
        </div>
        <div className="grid min-w-0 gap-5">
          <AnalyticsTableCard table={tables.regions} empty={NO_GROUPS} />
          <AnalyticsTableCard table={tables.combinations} empty={NO_GROUPS} />
        </div>
      </div>
      <p className="m-0 text-caption text-muted-foreground">
        One ticket can have several tags, regions or departments, so shares can add up to more than 100%.
      </p>
    </>
  )
}

export function QualityTab({ data }: Props) {
  const { sla, ratings, resolution, period, help } = data
  const targets = targetsTable(data)
  return (
    <>
      <div className={cn('grid gap-3', sla && 'grid-cols-2 md:grid-cols-4')}>
        {sla && (
          <>
            <StatCard
              label="First reply on time"
              value={share(sla.firstResponse.met, sla.firstResponse.total)}
              note={`${number(sla.firstResponse.met)} of ${number(sla.firstResponse.total)}`}
            />
            <StatCard
              label="Resolved on time"
              value={share(sla.resolution.met, sla.resolution.total)}
              note={`${number(sla.resolution.met)} of ${number(sla.resolution.total)}`}
            />
            <StatCard label="Overdue now" value={<span className={sla.overdueNow ? 'text-danger' : undefined}>{number(sla.overdueNow)}</span>} />
          </>
        )}
        <StatCard
          label="Average rating"
          value={
            ratings.average === null ? (
              '—'
            ) : (
              <span className="inline-flex flex-wrap items-center gap-2">
                {ratings.average.toFixed(1)}
                <RatingStars score={Math.round(ratings.average)} size={14} />
              </span>
            )
          }
          note={ratings.count ? `From ${number(ratings.count)} ${ratings.count === 1 ? 'rating' : 'ratings'}` : 'No ratings in this period'}
        />
      </div>
      {targets && (
        <AnalyticsTableCard
          table={targets}
          description="Time waiting on the requester doesn’t count against resolution."
          empty="No targets yet."
        />
      )}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <AnalyticsCard title="Resolution and reopening">
          <PairList
            rows={[
              ['Median time to resolve', hours(resolution.medianHours)],
              ['90% resolved within', hours(resolution.p90Hours)],
              ['Resolved, counted', number(resolution.eligibleCycles)],
              ['Tickets reopened', number(period.reopenedTickets)],
              ['Times reopened', number(period.reopenEvents)],
            ]}
          />
        </AnalyticsCard>
        <RatingsCard ratings={ratings} />
      </div>
      <AnalyticsTableCard table={articlesTable(data)} description={helpSummary(help)} empty="No help article activity in this period." />
    </>
  )
}

function helpSummary(help: AnalyticsHelp) {
  return [
    `${number(help.ticketsAvoided)} ${help.ticketsAvoided === 1 ? 'ticket' : 'tickets'} avoided`,
    `${number(help.suggestionOpens)} opens from suggestions`,
    `${number(help.otherOpens)} other opens`,
    `${share(help.helpful, help.helpful + help.notHelpful)} found helpful${
      help.suggestionAnswers ? ` (${share(help.suggestionHelpful, help.suggestionAnswers)} from suggestions)` : ''
    }`,
    help.pendingSolved > 0 && `${number(help.pendingSolved)} may still count, after 24 hours`,
  ].filter(Boolean).join(' · ')
}

function RatingsCard({ ratings }: { ratings: AnalyticsRatings }) {
  const [open, setOpen] = useState(false)
  return (
    <AnalyticsCard title="Ratings">
      <BarList
        rows={[...ratings.distribution].reverse().map(({ score, count }) => ({ label: `${score} ${score === 1 ? 'star' : 'stars'}`, count }))}
      />
      {ratings.count > 0 && (
        <div className="px-6 max-sm:px-4 pb-4">
          <Button type="button" variant="link" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide the details' : 'By team, category and agent'}
          </Button>
        </div>
      )}
      {open && ratingTables(ratings).map((table) => (
        <div key={table.title} className="border-t border-border">
          <AnalyticsRows table={table} />
        </div>
      ))}
    </AnalyticsCard>
  )
}

export function TeamsTab({ data }: Props) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <StatCard label="Open tickets without a team" value={number(data.current.awaitingTeam)} />
        <StatCard label="With a team, without an agent" value={number(data.current.awaitingAgent)} />
      </div>
      <AnalyticsTableCard
        table={workloadTable(data)}
        description="Open tickets now, and how many agents can take them."
        empty="There are no active teams."
      />
      <AnalyticsTableCard
        table={specialtyTable(data)}
        description="Who can work on what. A team’s open tickets may not all need that specialty."
        empty="There are no active specialties."
      />
    </>
  )
}
