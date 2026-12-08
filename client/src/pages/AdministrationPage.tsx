import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAppSelector } from '@/hooks/storeHooks'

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
