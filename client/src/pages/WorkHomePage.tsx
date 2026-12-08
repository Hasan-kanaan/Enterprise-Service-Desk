import { Link } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { usePagedList } from '@/hooks/usePagedList'
import { getWorkHome, type HomeSection } from '@/services/home.service'
import { getTicketOptions } from '@/services/tickets.service'
import { ErrorState, TicketRows } from '@/components/TicketUI'
import { SkeletonState } from '@/components/Skeleton'
import { RefreshSurface } from '@/components/RefreshSurface'
import { RatingStars } from '@/components/TicketRatingPanel'
import { SubtaskRows } from '@/components/SubtaskUI'
import type { NamedOption } from '@/types/tickets'
import type { Subtask } from '@/types/operations'

/** The support home page: own work at a glance, and own 30-day rating. */
export function WorkHomePage() {
  const user = useAppSelector((state) => state.auth.user)!
  const manager = user.role === 'MANAGER'
  const home = useResource(getWorkHome)
  const options = useResource(getTicketOptions)
  const subtasks = usePagedList<Subtask>('/tickets/subtasks', { currentWork: 'true', limit: 5 })
  const data = home.data
  const categories = options.data?.categories
  const firstName = user.displayName.trim().split(/\s+/)[0]
  const reload = () => {
    home.reload()
    subtasks.reload()
  }
  if (home.error && !data) return <ErrorState error={home.error} onRetry={home.reload} />
  return (
    <RefreshSurface busy={!!(home.loading && data)}>
      <div className="ticket-workspace work-home">
        <header className="page-heading">
          <div>
            <h1>Hi {firstName}</h1>
            <p className="muted">Your work at a glance. Overdue tickets have missed a response target; due today means the target ends before the business day does.</p>
          </div>
          <button className="button secondary" onClick={reload} disabled={home.loading}>
            <RefreshCw size={15} aria-hidden="true" /> Refresh
          </button>
        </header>
        {!data ? (
          <SkeletonState variant="cards" label="Loading your work..." />
        ) : (
          <>
            <section className="ticket-stats home-stats" aria-label="Your work in numbers">
              <Stat label={manager ? 'My active tickets' : 'Open tickets'} value={data.open} to="/work/tickets" />
              <Stat label="Overdue" value={data.overdue.count} to="/work/tickets?sla=overdue" alert={data.overdue.count > 0} />
              <Stat label="Due today" value={data.dueToday.count} to="/work/tickets?sla=due_today" />
              <Stat label="Waiting on employee" value={data.waiting.count} to="/work/tickets?status=WAITING_FOR_EMPLOYEE" />
              {manager && data.intake !== null && (
                <Stat label="Unowned intake" value={data.intake} to="/work/intake" alert={data.intake > 0} />
              )}
              <div className="stat-card rating-card">
                <span>{manager ? 'Rating of tickets you managed' : 'Your rating'} · {data.rating.days} days</span>
                {data.rating.average === null ? (
                  <p className="muted small">No ratings yet</p>
                ) : (
                  <>
                    <strong>{data.rating.average.toFixed(1)}</strong>
                    <RatingStars score={Math.round(data.rating.average)} size={14} />
                    <small className="muted">
                      from {data.rating.count} rating{data.rating.count === 1 ? '' : 's'}
                    </small>
                  </>
                )}
              </div>
            </section>
            <div className="home-grid">
              <HomeList
                title="Overdue"
                section={data.overdue}
                to="/work/tickets?sla=overdue"
                empty="Nothing overdue. Nice."
                categories={categories}
              />
              <HomeList
                title="Due today"
                section={data.dueToday}
                to="/work/tickets?sla=due_today"
                empty="Nothing else is due before the end of the business day."
                categories={categories}
              />
              <HomeList
                title="Waiting on employee"
                section={data.waiting}
                to="/work/tickets?status=WAITING_FOR_EMPLOYEE"
                empty="No tickets are waiting on a reply from the requester."
                categories={categories}
              />
              <HomeList
                title="Recently updated"
                section={data.recent}
                to="/work/tickets?sort=activity"
                empty="No active tickets."
                categories={categories}
              />
              <section className="panel">
                <div className="list-heading">
                  <h2>My subtasks</h2>
                  <Link to="/work/subtasks">See all</Link>
                </div>
                {subtasks.error && !subtasks.items.length ? (
                  <ErrorState error={subtasks.error} onRetry={subtasks.reload} />
                ) : subtasks.items.length ? (
                  <SubtaskRows subtasks={subtasks.items} />
                ) : subtasks.loading ? (
                  <SkeletonState label="Loading subtasks..." count={2} />
                ) : (
                  <p className="muted small home-empty">No open subtasks.</p>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </RefreshSurface>
  )
}

function Stat({ label, value, to, alert = false }: { label: string; value: number; to: string; alert?: boolean }) {
  return (
    <Link to={to} className={`stat-card stat-link${alert ? ' stat-alert' : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </Link>
  )
}

function HomeList({
  title,
  section,
  to,
  empty,
  categories,
}: {
  title: string
  section: HomeSection
  to: string
  empty: string
  categories?: NamedOption[]
}) {
  return (
    <section className="panel" aria-label={title}>
      <div className="list-heading">
        <h2>
          {title} <span className="muted small">({section.count})</span>
        </h2>
        {section.count > section.items.length && <Link to={to}>See all {section.count}</Link>}
      </div>
      {section.items.length ? (
        <TicketRows tickets={section.items} categories={categories} basePath="/work/tickets" origin="mine" />
      ) : (
        <p className="muted small home-empty">{empty}</p>
      )}
    </section>
  )
}
