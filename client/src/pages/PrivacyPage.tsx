import '@/privacy.css'
import { Link } from 'react-router-dom'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { getPrivacyNotice, type PrivacyNotice } from '@/services/privacy.service'

const years = (days: number) =>
  days % 365 === 0 ? `${days / 365} ${days === 365 ? 'year' : 'years'}` : `${days} days`

/**
 * The public privacy notice: what the service desk keeps, why, for how long,
 * who else handles it, and how to reach the privacy contact. Built from the
 * live settings, so it always matches what the system does.
 */
export function PrivacyPage() {
  const notice = useResource(getPrivacyNotice)
  return (
    <article className="privacy-notice panel" aria-labelledby="privacy-title">
      <h1 id="privacy-title">Privacy notice</h1>
      <p className="muted">How this service desk handles personal data.</p>
      {notice.loading && !notice.data ? (
        <LoadingState label="Loading the privacy notice..." variant="form" />
      ) : !notice.data ? (
        <ErrorState error={notice.error} onRetry={notice.reload} resourceName="privacy notice" />
      ) : (
        <NoticeBody notice={notice.data} />
      )}
      <p className="privacy-footer-link">
        <Link to="/login">Back to sign in</Link>
      </p>
    </article>
  )
}

function NoticeBody({ notice }: { notice: PrivacyNotice }) {
  const r = notice.retention
  return (
    <>
      <h2>What we keep and why</h2>
      <ul className="privacy-list">
        <li>
          Your account: name, work email, job title, phone number (if given), role, region, department, line managers
          and teams. Needed to sign you in and route your requests.
        </li>
        <li>
          Your requests: what you write, the files you attach, form answers, ratings and the history of the work.
          Needed to resolve them and to measure the service.
        </li>
        <li>
          Sign-in records: sessions, the device name, and security events with the network address they came from.
          Needed to keep accounts safe.
        </li>
      </ul>
      <h2>Who can read your requests</h2>
      <p>
        You, the people you add as watchers, and every member of support staff and administration (agents, managers,
        admins and the super admin) can read every ticket once it is with support. Only the people working on a ticket
        can change it. Internal notes are read by staff only. Requests waiting for approval are read by you and your
        approvers.
      </p>
      <h2>How long we keep it</h2>
      <table>
        <tbody>
          <tr>
            <th scope="row">Closed, cancelled and declined tickets</th>
            <td>
              Personal content (title, description, conversation, notes, form answers, attachments, who asked) is
              removed {years(r.anonymizeAfterDays)} after the ticket closes. Numbers such as category, dates and
              response times stay for reporting.
              {r.deleteAnonymizedAfterDays !== null &&
                ` The remaining record is deleted ${years(r.deleteAnonymizedAfterDays)} after closing.`}
            </td>
          </tr>
          <tr>
            <th scope="row">Attachments</th>
            <td>{years(r.attachmentDays)} after the ticket closes</td>
          </tr>
          <tr>
            <th scope="row">Security log (sign-ins, two-step sign-in)</th>
            <td>{years(r.auditSecurityDays)}</td>
          </tr>
          <tr>
            <th scope="row">Administration log</th>
            <td>{years(r.auditBusinessDays)}; network addresses are cleared after {r.auditIpDays} days</td>
          </tr>
          <tr>
            <th scope="row">Notifications</th>
            <td>{r.notificationDays} days</td>
          </tr>
          <tr>
            <th scope="row">Signed-out sessions and sign-in links</th>
            <td>
              {r.sessionDays} days ({r.refreshTokenDays} days for refresh tokens, {r.mfaChallengeDays} day for sign-in
              challenges)
            </td>
          </tr>
          <tr>
            <th scope="row">Deactivated accounts</th>
            <td>
              {r.autoEraseInactiveAfterDays === null
                ? 'Kept until erased on request.'
                : `Erased ${years(r.autoEraseInactiveAfterDays)} after deactivation, once their work is handed over.`}
            </td>
          </tr>
          <tr>
            <th scope="row">Backups</th>
            <td>
              Daily copies are kept {notice.backups.dailyDays} days and weekly copies {notice.backups.weeklyDays} days.
              Data removed from the service desk stays in backups until they expire.
            </td>
          </tr>
        </tbody>
      </table>
      <p className="muted small">
        Data under a legal hold (for a dispute or an investigation) is kept until the hold is released.
      </p>
      <h2>Other services</h2>
      <ul className="privacy-list">
        {notice.services.cloudStorage && <li>Attachments are stored with Google Cloud Storage.</li>}
        {notice.services.cloudBackups && <li>Encrypted database backups are stored with Google Cloud Storage.</li>}
        {notice.services.ai ? (
          <li>
            When AI features are switched on, ticket text you choose to send is processed by Google Gemini to suggest
            categories, routing and solutions.
          </li>
        ) : (
          <li>AI features are switched off: no ticket text is sent to an AI service.</li>
        )}
        {notice.services.email && <li>Notification emails are sent through the organization's mail provider.</li>}
      </ul>
      <h2>Your rights</h2>
      <p>
        You can download your data at any time from your profile ("Download my data"). To have data corrected or
        erased, or for any question about this notice, contact the privacy contact.
      </p>
      <p>
        <strong>Privacy contact: </strong>
        {notice.contact.name || notice.contact.email ? (
          <>
            {notice.contact.name}
            {notice.contact.name && notice.contact.email && ', '}
            {notice.contact.email && <a href={`mailto:${notice.contact.email}`}>{notice.contact.email}</a>}
          </>
        ) : (
          'your service desk administrator'
        )}
      </p>
    </>
  )
}
