import type { ReactNode } from 'react'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { useResource } from '@/hooks/useResource'
import { getPrivacyNotice, type PrivacyNotice } from '@/services/privacy.service'

const period = (days: number) =>
  days % 365 === 0 ? `${days / 365} ${days === 365 ? 'year' : 'years'}` : `${days} ${days === 1 ? 'day' : 'days'}`

const SECTIONS = [
  ['keep', 'What we keep'],
  ['read', 'Who can read your requests'],
  ['how-long', 'How long we keep it'],
  ['services', 'Other services'],
  ['rights', 'Your rights'],
] as const

export function PrivacyPage() {
  const notice = useResource(getPrivacyNotice)
  return (
    <div className="privacy-notice mx-auto grid w-full max-w-[900px] content-start gap-x-12 gap-y-6 pt-6 lg:grid-cols-[180px_minmax(0,1fr)]">
      <header className="grid gap-1 lg:col-start-2">
        <h1 className="m-0 text-h1">Privacy notice</h1>
        <p className="m-0 text-body text-muted-foreground">How this service desk handles personal data.</p>
      </header>
      {notice.data ? (
        <>
          <nav aria-label="Sections" className="lg:sticky lg:top-8 lg:self-start">
            <ul className="m-0 flex list-none flex-wrap gap-x-5 p-0 lg:grid">
              {SECTIONS.map(([id, label]) => (
                <li key={id}>
                  <a href={`#${id}`} className="inline-flex min-h-9 items-center text-small text-muted-foreground no-underline hover:text-foreground hover:underline max-lg:min-h-11">{label}</a>
                </li>
              ))}
            </ul>
          </nav>
          <article className="grid min-w-0 gap-9"><NoticeBody notice={notice.data} /></article>
        </>
      ) : (
        <div className="lg:col-start-2">
          {notice.loading ? (
            <LoadingState label="Loading the privacy notice..." variant="form" />
          ) : (
            <ErrorState error={notice.error} onRetry={notice.reload} resourceName="privacy notice" />
          )}
        </div>
      )}
    </div>
  )
}

function Section({ id, children }: { id: (typeof SECTIONS)[number][0]; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="grid scroll-mt-6 gap-2">
      <h2 id={`${id}-title`} className="m-0 text-h2">{SECTIONS.find(([section]) => section === id)?.[1]}</h2>
      {children}
    </section>
  )
}

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="m-0">
      {rows.map(([label, value]) => (
        <div key={label} className="grid gap-x-6 gap-y-1 border-b border-border py-3 text-small last:border-b-0 sm:grid-cols-[190px_minmax(0,1fr)]">
          <dt className="font-medium">{label}</dt>
          <dd className="m-0 text-muted-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const prose = 'm-0 text-small leading-relaxed text-muted-foreground'

function NoticeBody({ notice }: { notice: PrivacyNotice }) {
  const { retention: r, services, backups, contact } = notice
  const storage = [services.cloudStorage && 'attachments', services.cloudBackups && 'encrypted database backups'].filter(Boolean).join(' and ')
  const serviceRows: [string, ReactNode][] = [
    ...(storage ? ([['Google Cloud Storage', storage[0].toUpperCase() + storage.slice(1)]] as [string, ReactNode][]) : []),
    services.ai
      ? ['Google Gemini', 'Your chats with the assistant (with the requests it looks up and a short summary), and ticket text for suggested solutions, when AI features are on']
      : ['AI features', 'Switched off. No ticket text is sent to an AI service.'],
    ...(services.email ? ([['Your mail provider', 'Notification emails']] as [string, ReactNode][]) : []),
  ]
  return (
    <>
      <Section id="keep">
        <Rows
          rows={[
            ['Your account', 'Name, work email, job title, phone number if given, role, region, department, line managers and teams. Needed to sign you in and route your requests.'],
            ['Your requests', 'What you write, files, form answers, ratings and the history of the work. Needed to resolve them and measure the service.'],
            ['Sign-in records', 'Sessions, the device name, and security events with their network address. Needed to keep accounts safe.'],
          ]}
        />
      </Section>
      <Section id="read">
        <p className={prose}>
          You, your followers, and all support staff and administrators can read a ticket once it’s with support. Only the people working on it can
          change it. Internal notes are for staff only. While a request waits for approval, only you and your approvers can read it.
        </p>
        <p className={prose}>
          Only you can read your chats with the assistant. When it can’t answer something, support staff see the words it searched for, without your name.
        </p>
      </Section>
      <Section id="how-long">
        <Rows
          rows={[
            [
              'Closed, cancelled and declined tickets',
              <>
                Personal content (title, description, conversation, notes, form answers, files, who asked) is removed {period(r.anonymizeAfterDays)} after
                closing. Category, dates and response times stay for reports.
                {r.deleteAnonymizedAfterDays !== null && ` The rest is deleted ${period(r.deleteAnonymizedAfterDays)} after closing.`}
              </>,
            ],
            ['Attachments', `${period(r.attachmentDays)} after the ticket closes`],
            ['Security log', `${period(r.auditSecurityDays)}, for sign-ins and two-step sign-in`],
            ['Administration log', `${period(r.auditBusinessDays)}. Network addresses are cleared after ${period(r.auditIpDays)}.`],
            ['Notifications', period(r.notificationDays)],
            [
              'Old sessions and links',
              `${period(r.sessionDays)}. Refresh tokens ${period(r.refreshTokenDays)}, sign-in challenges ${period(r.mfaChallengeDays)}.`,
            ],
            [
              'Browsers you signed in on',
              'A cookie remembers for 180 days that this browser has signed in to your account, so failed attempts by someone else don’t slow you down here. It holds no name or email address.',
            ],
            [
              'Deactivated accounts',
              r.autoEraseInactiveAfterDays === null
                ? 'Kept until erased on request'
                : `Erased ${period(r.autoEraseInactiveAfterDays)} after deactivation, once their work is handed over`,
            ],
            [
              'Backups',
              `Daily copies ${period(backups.dailyDays)}, weekly copies ${period(backups.weeklyDays)}. Removed data stays in them until they expire.`,
            ],
          ]}
        />
        <p className={prose}>Data under a legal hold, for a dispute or an investigation, is kept until the hold is released.</p>
      </Section>
      <Section id="services"><Rows rows={serviceRows} /></Section>
      <Section id="rights">
        <p className={prose}>
          Download your data any time from Account settings. To have it corrected or erased, or to ask about this notice, write to{' '}
          {contact.name || contact.email ? (
            <>
              {contact.name && <strong className="font-medium text-foreground">{contact.name}</strong>}
              {contact.name && contact.email && ', '}
              {contact.email && <a href={`mailto:${contact.email}`}>{contact.email}</a>}
            </>
          ) : (
            'your service desk administrator'
          )}
          .
        </p>
      </Section>
    </>
  )
}
