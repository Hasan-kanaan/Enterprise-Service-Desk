import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { getAdminOverview, type AdminOverview } from '@/services/admin-overview.service'
import { getBlockedErasures, type BlockedErasure } from '@/services/privacy.service'
import { describeAuditEvent } from '@/services/audit.service'
import { formatDate } from '@/types/ticketPresentation'

type AttentionItem = { key: string; title: string; detail: string; to: string }

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/** How long ago, roughly: "3 days", "5 hours". */
function waitedFor(since: string, now: string) {
  const hours = Math.max(0, (new Date(now).getTime() - new Date(since).getTime()) / 3_600_000)
  return hours >= 48 ? plural(Math.floor(hours / 24), 'day') : plural(Math.max(1, Math.floor(hours)), 'hour')
}

/** Only what needs attention: an item appears when its count is above zero. */
function attentionItems(overview: AdminOverview, blocked: BlockedErasure[] = []): AttentionItem[] {
  const items: AttentionItem[] = []
  if (blocked.length)
    items.push({
      key: 'erasure',
      title: `${plural(blocked.length, 'deactivated account')} waiting for automatic erasure`,
      detail: `${blocked
        .slice(0, 3)
        .map((person) => person.displayName)
        .join(', ')}${blocked.length > 3 ? ' and more' : ''}: hand over their work${
        blocked.some((person) => person.onHold) ? ' (or release the legal hold)' : ''
      } first.`,
      to: '/admin/accounts',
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
      title: `${plural(approvals.waiting, 'request')} waiting for approval`,
      detail: parts.join(' · '),
      to: '/admin/approvals',
    })
  }
  if (lineManagers.inactive)
    items.push({
      key: 'line-manager-inactive',
      title: `${plural(lineManagers.inactive, 'person', 'people')} with an inactive line manager`,
      detail: 'Their approval requests can go to someone who no longer works here.',
      to: '/admin/accounts?lineManagerInactive=true',
    })
  if (lineManagers.none)
    items.push({
      key: 'no-line-manager',
      title: `${plural(lineManagers.none, 'person', 'people')} without a line manager`,
      detail: 'Employees, managers and agents. Approvals fall back to the department head or skip.',
      to: '/admin/accounts?noLineManager=true',
    })
  if (accounts.notActivated)
    items.push({
      key: 'not-activated',
      title: `${plural(accounts.notActivated, 'account')} not activated yet`,
      detail: accounts.failedInvitations
        ? `${plural(accounts.failedInvitations, 'activation email')} failed: resend from Accounts.`
        : 'They have not set a password from their activation email.',
      to: '/admin/accounts',
    })
  if (mfa.notSetUp || mfa.locked)
    items.push({
      key: 'mfa',
      title: 'Two-step sign-in',
      detail: [
        mfa.notSetUp ? `${plural(mfa.notSetUp, 'person', 'people')} required to use it have not set it up` : '',
        mfa.locked ? `${plural(mfa.locked, 'person', 'people')} locked out after wrong codes right now` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      to: '/admin/accounts',
    })
  if (overview.teamsWithoutManager)
    items.push({
      key: 'teams',
      title: `${plural(overview.teamsWithoutManager, 'team')} without a manager`,
      detail: 'Nobody there is assigned new tickets automatically.',
      to: '/admin/organization',
    })
  if (overview.unroutableCategories?.length)
    items.push({
      key: 'routing',
      title: `${plural(overview.unroutableCategories.length, 'category', 'categories')} routing can't place`,
      detail: `No team with an active manager covers ${overview.unroutableCategories
        .slice(0, 3)
        .map((category) => category.name)
        .join(', ')}${overview.unroutableCategories.length > 3 ? ' and more' : ''}.`,
      to: '/admin/ticket-routing',
    })
  if (system) {
    const parts = [
      system.workersNeedingAttention.length
        ? `${plural(system.workersNeedingAttention.length, 'background worker')} need attention`
        : '',
      system.failedEmails ? `${plural(system.failedEmails, 'email')} failed` : '',
      system.backup.alert
        ? system.backup.lastSuccessAt
          ? `last good backup ${formatDate(system.backup.lastSuccessAt, true)}`
          : 'no successful backup yet'
        : '',
      system.mail.configured && system.mail.reachable === false ? 'mail server not reachable' : '',
    ].filter(Boolean)
    if (parts.length)
      items.push({
        key: 'system',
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
    return resource.error ? (
      <ErrorState error={resource.error} onRetry={resource.reload} />
    ) : (
      <LoadingState label="Checking what needs attention..." />
    )
  const items = attentionItems(overview, blocked.data)
  return (
    <>
      <section className="panel admin-overview" aria-labelledby="attention-heading">
        <h2 id="attention-heading">Needs your attention</h2>
        {items.length ? (
          <ul className="attention-list">
            {items.map((item) => (
              <li key={item.key}>
                <Link to={item.to}>
                  <strong>{item.title}</strong>
                  {item.detail && <span className="small muted">{item.detail}</span>}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Nothing needs your attention.</p>
        )}
        {overview.announcement && (
          <p className="small">
            <strong>Showing now:</strong> {overview.announcement.message}{' '}
            <Link to="/admin/announcements">Announcements</Link>
          </p>
        )}
      </section>
      {overview.recentChanges.length > 0 && (
        <section className="panel admin-overview" aria-labelledby="recent-heading">
          <h2 id="recent-heading">Recent changes</h2>
          <ul className="attention-list">
            {overview.recentChanges.map((event) => (
              <li key={event.id}>
                <span>
                  {describeAuditEvent({
                    ...event,
                    scope: 'BUSINESS',
                    actorId: null,
                    actorRole: null,
                    changes: null,
                    details: null,
                  })}
                </span>
                <span className="small muted"> {formatDate(event.createdAt, true)}</span>
              </li>
            ))}
          </ul>
          <Link className="small" to="/admin/audit-log">
            Open the audit log
          </Link>
        </section>
      )}
    </>
  )
}

const destinations = [
  {
    title: 'Accounts',
    description: 'People, roles and account access',
    to: '/admin/accounts',
  },
  {
    title: 'Organization',
    description: 'Teams, coverage, Regions and Departments',
    to: '/admin/organization',
  },
  {
    title: 'Ticket configuration',
    description: 'Categories and tags',
    to: '/admin/ticket-configuration',
  },
  {
    title: 'Announcements',
    description: 'Banners for everyone, e.g. "Email is down, we\'re on it"',
    to: '/admin/announcements',
  },
]
export function AdministrationPage() {
  const role = useAppSelector((state) => state.auth.user?.role)
  const superAdmin = role === 'SUPER_ADMIN'
  const visibleDestinations = [
    ...destinations,
    {
      title: 'Ticket routing',
      description: 'Automatic Manager assignment and category coverage',
      to: '/admin/ticket-routing',
    },
    {
      title: 'Company knowledge',
      description: superAdmin
        ? 'Manage documents and processing status'
        : 'View the documents AI answers from (the super admin manages them)',
      to: '/admin/company-knowledge',
    },
    {
      title: superAdmin ? 'System settings' : 'Business settings',
      description: superAdmin
        ? 'AI, search, email, response targets, business hours and ticket timing'
        : 'Response targets, business hours, default priority and ticket timing',
      to: '/admin/settings',
    },
    {
      title: 'Audit log',
      description: superAdmin
        ? 'Who changed what and when, including sign-ins and technical settings'
        : 'Who changed accounts, teams, settings and other records, and when',
      to: '/admin/audit-log',
    },
    ...(superAdmin
      ? [
          {
            title: 'System health',
            description: 'Background workers, email backlog, Docling and Gemini',
            to: '/admin/system-health',
          },
          {
            title: 'Data protection',
            description: 'Legal holds, exports and personal data requests',
            to: '/admin/data-protection',
          },
        ]
      : []),
  ]
  return (
    <div className="ticket-workspace">
      <header className="page-heading">
        <div>
          <h1>Administration</h1>
          <p className="muted">
            Manage your service desk's people and configuration.
          </p>
        </div>
      </header>
      <Overview />
      <nav
        className="panel admin-destinations"
        aria-label="Administration areas"
      >
        {visibleDestinations.map((item) => (
          <Link key={item.to} className="ticket-row" to={item.to}>
            <div className="ticket-row-main">
              <div>
                <h2>{item.title}</h2>
                <p>{item.description}</p>
              </div>
            </div>
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
        ))}
      </nav>
    </div>
  )
}
