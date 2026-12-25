import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { CircleCheck, RefreshCw, Star } from 'lucide-react'
import { EmptyState } from '@/components/patterns/EmptyState'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { PageHeader } from '@/components/patterns/PageHeader'
import { StatCard } from '@/components/patterns/StatCard'
import { Button } from '@/components/ui/button'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { usePagedList } from '@/hooks/usePagedList'
import { useTakeSubtask } from '@/hooks/useTake'
import { getWorkHome } from '@/services/home.service'
import { getWorkspace } from '@/services/operations.service'
import { getTicketOptions } from '@/services/tickets.service'
import { ErrorState, TicketRows } from '@/components/TicketUI'
import { SkeletonState } from '@/components/Skeleton'
import { RefreshSurface } from '@/components/RefreshSurface'
import { SubtaskTable } from '@/components/SubtaskUI'
import { cn } from '@/lib/utils'
import type { NamedOption, TicketSummary } from '@/types/tickets'
import type { Subtask } from '@/types/operations'

const seeAll = 'text-label text-primary no-underline hover:underline'

export function WorkHomePage() {
  const user = useAppSelector((state) => state.auth.user)!
  const manager = user.role === 'MANAGER'
  const list = manager ? '/work/team' : '/work/tickets'
  const home = useResource(getWorkHome)
  const options = useResource(getTicketOptions)
  const subtasks = usePagedList<Subtask>('/tickets/subtasks', { currentWork: 'true', limit: 5 })
  const workspace = useResource(getWorkspace)
  const taking = useTakeSubtask(workspace.data?.teams ?? [], subtasks.reload)
  const data = home.data
  const categories = options.data?.categories
  const firstName = user.displayName.trim().split(/\s+/)[0]
  const reload = () => {
    home.reload()
    subtasks.reload()
  }
  if (home.error && !data) return <ErrorState error={home.error} onRetry={home.reload} />
  const first = data ? [...data.overdue.items, ...data.dueToday.items.filter((item) => !data.overdue.items.some((late) => late.id === item.id))] : []
  const nothing =
    !!data && !data.open && !data.unassigned && !data.waiting.count && !data.recent.items.length && !subtasks.loading && !subtasks.error && !subtasks.items.length
  return (
    <RefreshSurface busy={!!(home.loading && data)}>
      <div className="work-home grid gap-6">
        <PageHeader
          title={<>Hi {firstName}</>}
          description={manager ? 'Your teams’ work at a glance.' : 'Your work at a glance.'}
          actions={
            <Button variant="secondary" onClick={reload} disabled={home.loading}>
              <RefreshCw aria-hidden="true" /> Refresh
            </Button>
          }
        />
        {!data ? (
          <SkeletonState variant="cards" label="Loading your work..." />
        ) : (
          <>
            <section
              className="home-stats grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-flow-col xl:auto-cols-fr xl:grid-cols-none"
              aria-label="Your work in numbers"
            >
              <Stat label="Overdue" value={data.overdue.count} to={`${list}?sla=overdue`} alert={data.overdue.count > 0} />
              <Stat label="Due today" value={data.dueToday.count} to={`${list}?sla=due_today`} />
              <Stat label={manager ? 'Open in my teams' : 'Open tickets'} value={data.open} to={list} />
              <Stat label="Waiting on employee" value={data.waiting.count} to={`${list}?status=WAITING_FOR_EMPLOYEE`} />
              <Stat label="Unassigned" value={data.unassigned} to="/work/unassigned" alert={data.unassigned > 0} />
              <StatCard
                label={`Rating, ${data.rating.days} days`}
                value={
                  data.rating.average === null ? (
                    <span title="No ratings yet">—</span>
                  ) : (
                    <span className="flex items-center gap-1.5" title={manager ? 'Rating of your teams’ tickets' : 'From requesters of tickets you finished'}>
                      {data.rating.average.toFixed(1)}
                      <Star className="size-4 fill-current text-warning" aria-label="stars" />
                      <span className="text-caption font-normal text-muted-foreground">({data.rating.count})</span>
                    </span>
                  )
                }
              />
            </section>
            {nothing ? (
              <TableCard>
                <EmptyState icon={CircleCheck} tone="success" title="You’re all caught up" description="New work appears here." />
              </TableCard>
            ) : (
              <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
                <div className="grid min-w-0 gap-5">
                  <HomeList
                    title="Do first"
                    count={data.overdue.count + data.dueToday.count}
                    links={
                      <>
                        {data.overdue.count > data.overdue.items.length && <Link className={seeAll} to={`${list}?sla=overdue`}>All overdue</Link>}
                        {data.dueToday.count > data.dueToday.items.length && <Link className={seeAll} to={`${list}?sla=due_today`}>All due today</Link>}
                      </>
                    }
                    items={first}
                    empty="Nothing is overdue or due today."
                    categories={categories}
                    origin={manager ? 'team' : 'mine'}
                  />
                  <HomeList
                    title="Waiting on employee"
                    count={data.waiting.count}
                    links={
                      data.waiting.count > data.waiting.items.length && (
                        <Link className={seeAll} to={`${list}?status=WAITING_FOR_EMPLOYEE`}>See all {data.waiting.count}</Link>
                      )
                    }
                    items={data.waiting.items}
                    empty="No tickets are waiting for a reply."
                    categories={categories}
                    origin={manager ? 'team' : 'mine'}
                  />
                </div>
                <div className="grid min-w-0 gap-5">
                  <TableCard>
                    <TableCardHeader title={manager ? 'Subtasks' : 'My subtasks'} actions={<Link className={seeAll} to="/work/subtasks">See all</Link>} />
                    {subtasks.error && !subtasks.items.length ? (
                      <div className="p-6"><ErrorState error={subtasks.error} onRetry={subtasks.reload} /></div>
                    ) : subtasks.items.length ? (
                      <SubtaskTable subtasks={subtasks.items} compact taking={taking} />
                    ) : subtasks.loading ? (
                      <div className="p-6"><SkeletonState label="Loading subtasks..." count={2} /></div>
                    ) : (
                      <EmptyLine>No open subtasks.</EmptyLine>
                    )}
                  </TableCard>
                  <HomeList
                    title="Recently updated"
                    count={data.recent.count}
                    links={data.recent.count > data.recent.items.length && <Link className={seeAll} to={`${list}?sort=activity`}>See all</Link>}
                    items={data.recent.items}
                    empty="No active tickets."
                    categories={categories}
                    origin={manager ? 'team' : 'mine'}
                    narrow
                  />
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </RefreshSurface>
  )
}

function Stat({ label, value, to, alert = false }: { label: string; value: number; to: string; alert?: boolean }) {
  return (
    <Link
      to={to}
      className="stat-link grid min-w-0 rounded-xl text-inherit no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring [&>div]:h-full [&>div]:transition-colors hover:[&>div]:border-primary"
    >
      <StatCard label={label} value={<span className={cn(alert && 'text-danger')}>{value}</span>} />
    </Link>
  )
}

function EmptyLine({ children }: { children: ReactNode }) {
  return <p className="home-empty m-0 px-6 py-4 max-sm:px-4 text-small text-muted-foreground">{children}</p>
}

function HomeList({
  title,
  count,
  links,
  items,
  empty,
  categories,
  origin,
  narrow = false,
}: {
  title: string
  count: number
  links?: ReactNode
  items: TicketSummary[]
  empty: string
  categories?: NamedOption[]
  origin: 'mine' | 'team'
  narrow?: boolean
}) {
  return (
    <section aria-label={title} className="min-w-0">
      <TableCard>
        <TableCardHeader title={title} count={count} actions={links} />
        {items.length ? (
          <TicketRows tickets={items} categories={categories} basePath="/work/tickets" origin={origin} narrow={narrow} />
        ) : (
          <EmptyLine>{empty}</EmptyLine>
        )}
      </TableCard>
    </section>
  )
}
