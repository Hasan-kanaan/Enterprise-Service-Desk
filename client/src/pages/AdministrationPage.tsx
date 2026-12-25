import {
  ArrowRight,
  Building2,
  ClipboardCheck,
  HeartPulse,
  KeyRound,
  Megaphone,
  Route,
  UserMinus,
  UserX,
  Users,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { getAdminOverview, type AdminOverview } from '@/services/admin-overview.service'
import { getBlockedErasures, type BlockedErasure } from '@/services/privacy.service'
import { describeAuditEvent } from '@/services/audit.service'
import { formatDate } from '@/types/ticketPresentation'
import { Avatar } from '@/components/Avatar'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { TableCardHeader } from '@/components/patterns/TableCard'
import { PageHeader } from '@/components/patterns/PageHeader'
import { cn } from '@/lib/utils'

type AttentionItem = {
  key: string
  title: string
  detail: string
  to: string
  /** The card's link: what you do there. */
  action: string
  icon: LucideIcon
  tone?: 'warning' | 'danger'
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/** How long ago, roughly: "3 days", "5 hours". */
function waitedFor(since: string, now: string) {
  const minutes = Math.max(0, (new Date(now).getTime() - new Date(since).getTime()) / 60_000)
  if (minutes < 60) return plural(Math.max(1, Math.floor(minutes)), 'minute')
  const hours = Math.floor(minutes / 60)
  return hours >= 48 ? plural(Math.floor(hours / 24), 'day') : plural(hours, 'hour')
}

/** Only what needs attention: an item appears when its count is above zero. */
function attentionItems(overview: AdminOverview, blocked: BlockedErasure[] = []): AttentionItem[] {
  const items: AttentionItem[] = []
  if (blocked.length)
    items.push({
      key: 'erasure',
      action: 'Open accounts',
      icon: UserX,
      title: `${plural(blocked.length, 'deactivated account')} waiting for automatic erasure`,
      detail: `${blocked
        .slice(0, 3)
        .map((person) => person.displayName)
        .join(', ')}${blocked.length > 3 ? ' and more' : ''}: hand over their work${
        blocked.some((person) => person.onHold) ? ' (or release the legal hold)' : ''
      } first.`,
      to: '/admin/accounts?status=INACTIVE',
    })
  const { approvals, lineManagers, accounts, mfa, system } = overview
  if (approvals.waiting) {
    const parts = [
      approvals.oldestRequestedAt
        ? `oldest waiting ${waitedFor(approvals.oldestRequestedAt, overview.checkedAt)}`
        : '',
      approvals.stuck ? `${approvals.stuck} with an inactive or overdue approver` : '',
      approvals.waitingForRequester
        ? `${approvals.waitingForRequester} waiting for the requester's answer`
        : '',
    ].filter(Boolean)
    items.push({
      key: 'approvals',
      action: 'Review approvals',
      icon: ClipboardCheck,
      title: `${plural(approvals.waiting, 'request')} waiting for approval`,
      detail: parts.join(' · '),
      to: '/admin/approvals',
    })
  }
  if (lineManagers.inactive)
    items.push({
      key: 'line-manager-inactive',
      action: 'View people',
      icon: UserMinus,
      title: `${plural(lineManagers.inactive, 'person', 'people')} with an inactive line manager`,
      detail: 'Their approval requests can go to someone who no longer works here.',
      to: '/admin/accounts?lineManagerInactive=true',
    })
  if (lineManagers.none)
    items.push({
      key: 'no-line-manager',
      action: 'Assign managers',
      icon: UsersRound,
      title: `${plural(lineManagers.none, 'person', 'people')} without a line manager`,
      detail: 'Employees, managers and agents. Approvals fall back to the department head or skip.',
      to: '/admin/accounts?noLineManager=true',
    })
  if (accounts.notActivated)
    items.push({
      key: 'not-activated',
      action: 'Open accounts',
      icon: Users,
      title: `${plural(accounts.notActivated, 'account')} not activated yet`,
      detail: accounts.failedInvitations
        ? `${plural(accounts.failedInvitations, 'activation email')} failed: resend from Accounts.`
        : 'They have not set a password from their activation email.',
      to: '/admin/accounts?notActivated=true',
    })
  if (mfa.notSetUp || mfa.locked)
    items.push({
      key: 'mfa',
      action: 'View people',
      icon: KeyRound,
      title: 'Two-step sign-in',
      detail: [
        mfa.notSetUp ? `${plural(mfa.notSetUp, 'person', 'people')} still ${mfa.notSetUp === 1 ? 'has' : 'have'} to set it up` : '',
        mfa.locked ? `${plural(mfa.locked, 'person', 'people')} locked out after wrong codes right now` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      to: `/admin/accounts?twoStep=${mfa.notSetUp ? 'missing' : 'locked'}`,
    })
  if (overview.teamsWithoutManager)
    items.push({
      key: 'teams',
      action: 'Show teams',
      icon: Building2,
      title: `${plural(overview.teamsWithoutManager, 'team')} without a manager`,
      detail: 'Nobody is told about their new and late tickets.',
      to: '/admin/organization?needsManager=true',
    })
  if (overview.unroutableCategories?.length)
    items.push({
      key: 'routing',
      action: 'Open ticket routing',
      icon: Route,
      title: `${plural(overview.unroutableCategories.length, 'category', 'categories')} routing can't place`,
      detail: `No active team covers ${overview.unroutableCategories
        .slice(0, 3)
        .map((category) => category.name)
        .join(', ')}${overview.unroutableCategories.length > 3 ? ' and more' : ''}.`,
      to: '/admin/ticket-routing',
    })
  if (system) {
    const parts = [
      system.workersNeedingAttention.length
        ? `${plural(system.workersNeedingAttention.length, 'background worker')} ${system.workersNeedingAttention.length === 1 ? 'needs' : 'need'} attention`
        : '',
      system.failedEmails ? `${plural(system.failedEmails, 'email')} failed` : '',
      system.backup.alert
        ? system.backup.lastSuccessAt
          ? `Last good backup ${formatDate(system.backup.lastSuccessAt, true)}`
          : 'No successful backup yet'
        : '',
      system.mail.configured && system.mail.reachable === false ? 'Mail server not reachable' : '',
    ].filter(Boolean)
    if (parts.length)
      items.push({
        key: 'system',
        action: 'Open system health',
        icon: HeartPulse,
        tone: system.backup.alert || system.workersNeedingAttention.length ? 'danger' : 'warning',
        title: 'System health',
        detail: parts.join(' · '),
        to: '/admin/system-health',
      })
  }
  return items
}

function Overview() {
  const resource = useResource(getAdminOverview)
  const blocked = useResource(getBlockedErasures)
  const overview = resource.data
  if (!overview)
    return (
      <>
        {resource.error ? (
          <ErrorState error={resource.error} onRetry={resource.reload} />
        ) : (
          <LoadingState label="Checking what needs attention..." />
        )}
      </>
    )
  const items = attentionItems(overview, blocked.data)
  return (
    <>
      {overview.announcement && (
        <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border bg-card px-4 py-3 text-small">
          <Megaphone className="size-4 text-primary" aria-hidden="true" />
          <strong className="font-medium">Showing now:</strong> {overview.announcement.message}{' '}
          <Link className="text-primary underline-offset-4 hover:underline" to="/admin/announcements">Announcements</Link>
        </p>
      )}
      {items.length > 0 && (
        <section className="grid gap-3" aria-labelledby="attention-heading">
          <div className="flex items-center gap-2">
            <h2 id="attention-heading" className="m-0 text-h2">Needs your attention</h2>
            <Badge tone="warning">{items.length}</Badge>
          </div>
          <ul className="attention-list m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((item) => (
              <li key={item.key}>
                <Card className="h-full gap-3 p-5 pb-2.5">
                  <span
                    className={cn(
                      'flex size-9 items-center justify-center rounded-lg',
                      item.tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning',
                    )}
                  >
                    <item.icon className="size-4" aria-hidden="true" />
                  </span>
                  <div className="grid gap-1">
                    <strong className="text-body font-semibold">{item.title}</strong>
                    {item.detail && <span className="text-small text-muted-foreground">{item.detail}</span>}
                  </div>
                  <Link
                    to={item.to}
                    className="mt-auto inline-flex min-h-11 w-fit items-center gap-1.5 rounded-sm text-label text-primary no-underline outline-none hover:underline hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {item.action}<span className="sr-only">: {item.title}</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}
      <RecentChanges overview={overview} />
    </>
  )
}

function RecentChanges({ overview }: { overview: AdminOverview }) {
  if (!overview.recentChanges.length) return null
  return (
    <Card role="region" aria-labelledby="recent-heading">
      <TableCardHeader
        title="Recent changes"
        titleId="recent-heading"
        className="flex-nowrap py-1.5"
        actions={
          <Link className="inline-flex min-h-11 items-center gap-1.5 rounded-sm text-label text-primary no-underline outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring" to="/admin/audit-log">
            Open audit log <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        }
      />
      <CardContent className="p-0">
        <ul className="m-0 list-none divide-y divide-border p-0">
          {overview.recentChanges.map((event) => {
            const sentence = describeAuditEvent({
              ...event,
              scope: 'BUSINESS',
              actorId: null,
              actorRole: null,
              changes: null,
              details: null,
            })
            const actor = event.actorName && sentence.startsWith(event.actorName) ? event.actorName : null
            return (
              <li key={event.id} className="flex items-center gap-3 px-6 max-sm:px-4 py-3">
                <Avatar displayName={event.actorName} size={26} />
                <span className="min-w-0 flex-1 text-small text-muted-foreground [overflow-wrap:anywhere]">
                  {actor ? (
                    <>
                      <strong className="font-medium text-foreground">{actor}</strong>
                      {sentence.slice(actor.length)}
                    </>
                  ) : (
                    sentence
                  )}
                </span>
                <time dateTime={event.createdAt} className="shrink-0 text-caption text-subtle-foreground">
                  {formatDate(event.createdAt, true)}
                </time>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}

export function AdministrationPage() {
  return (
    <div className="ticket-workspace grid gap-6">
      <PageHeader title="Administration" description="People and configuration at a glance." />
      <Overview />
    </div>
  )
}
