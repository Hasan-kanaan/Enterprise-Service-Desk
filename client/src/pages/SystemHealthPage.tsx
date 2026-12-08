import { useEffect, useState } from 'react'
import '@/monitoring.css'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { useResource } from '@/hooks/useResource'
import { getSystemHealth, type ServiceCheck, type SystemHealth, type WorkerStatus } from '@/services/system-health.service'

const REFRESH_MS = 30_000

const statusText: Record<WorkerStatus, string> = {
  OK: 'Working',
  RUNNING: 'Running now',
  FAILING: 'Failing',
  LATE: 'Stopped or late',
  STUCK: 'Stuck',
  WAITING: 'Waiting for first run',
  DISABLED: 'Off',
}
const tone: Record<WorkerStatus, 'good' | 'bad' | 'warn' | 'quiet'> = {
  OK: 'good',
  RUNNING: 'good',
  FAILING: 'bad',
  LATE: 'bad',
  STUCK: 'bad',
  WAITING: 'quiet',
  DISABLED: 'quiet',
}

/** "3 min ago", "2 h ago". */
function ago(value: string | null, now: number) {
  if (!value) return 'never'
  const seconds = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000))
  if (seconds < 60) return `${seconds} s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`
  if (seconds < 172800) return `${Math.round(seconds / 3600)} h ago`
  return `${Math.round(seconds / 86400)} days ago`
}
const every = (ms: number) => (ms < 60_000 ? `every ${ms / 1000} s` : `every ${ms / 60_000} min`)
const duration = (seconds: number) =>
  seconds < 3600
    ? `${Math.round(seconds / 60)} min`
    : seconds < 172800
      ? `${Math.round(seconds / 3600)} h`
      : `${Math.round(seconds / 86400)} days`

/** SUPER_ADMIN: background workers, queues and outside services at a glance. */
export function SystemHealthPage() {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), REFRESH_MS)
    return () => clearInterval(timer)
  }, [])
  const resource = useResource(getSystemHealth, 0, tick)
  const report = resource.data
  return (
    <div className="ticket-workspace">
      <header className="page-heading">
        <div>
          <h1>System health</h1>
          <p className="muted">
            Whether the background workers are running, what is waiting in their queues, and whether Docling and
            Gemini answer. Refreshes every 30 seconds.
          </p>
        </div>
        <button className="button secondary" type="button" onClick={resource.reload} disabled={resource.loading}>
          Check now
        </button>
      </header>
      {!report && resource.loading ? (
        <LoadingState label="Checking the system..." />
      ) : !report ? (
        <ErrorState error={resource.error} onRetry={resource.reload} resourceName="system health" />
      ) : (
        <HealthReport report={report} />
      )}
    </div>
  )
}

function HealthReport({ report }: { report: SystemHealth }) {
  const now = new Date(report.checkedAt).getTime()
  const { queues, services } = report
  const problems = [
    ...report.workers
      .filter((worker) => tone[worker.status] === 'bad')
      .map((worker) => `${worker.label}: ${statusText[worker.status].toLowerCase()}`),
    ...(
      [
        ['Mail', services.mail],
        ['Docling', services.docling],
        ['Gemini', services.gemini],
      ] as const
    )
      .filter(([, check]) => check.invalid || (check.configured && check.reachable === false))
      .map(([name, check]) => `${name}: ${check.invalid ? 'settings invalid' : 'not reachable'}`),
    ...(queues.emails.failed ? [`${queues.emails.failed} emails failed`] : []),
    ...(queues.invitations.failed ? [`${queues.invitations.failed} activation emails failed`] : []),
    ...(queues.documentProcessing.failed ? [`${queues.documentProcessing.failed} documents failed to process`] : []),
    ...(queues.knowledgeEmbeddings.failed ? [`${queues.knowledgeEmbeddings.failed} documents failed search setup`] : []),
  ]
  return (
    <>
      <section
        className={`panel health-summary ${problems.length || !report.database.ok ? 'health-bad' : 'health-good'}`}
        role="status"
      >
        <strong>
          {!report.database.ok
            ? 'The database is not answering.'
            : problems.length
              ? `${problems.length} ${problems.length === 1 ? 'thing needs' : 'things need'} attention: ${problems.join('; ')}.`
              : 'Everything is running.'}
        </strong>
        <span className="small muted">
          Checked {new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' }).format(now)} · server up{' '}
          {duration(report.server.uptimeSeconds)} · {report.server.memoryMb} MB memory · Node {report.server.nodeVersion}
          {report.database.ok && ` · database answered in ${report.database.latencyMs} ms`}
        </span>
      </section>

      <section className="panel">
        <h2 className="health-title">Queues</h2>
        <div className="ticket-stats health-queues">
          <Queue
            label="Emails"
            main={`${queues.emails.waiting} waiting`}
            alert={queues.emails.failed > 0 ? `${queues.emails.failed} failed` : undefined}
            note={`${queues.emails.sentLast24h} sent in the last 24 h`}
          />
          <Queue
            label="Activation emails from imports"
            main={`${queues.invitations.waiting} waiting`}
            alert={queues.invitations.failed > 0 ? `${queues.invitations.failed} failed` : undefined}
            note="Sent by the email worker"
          />
          <Queue
            label="Documents to process"
            main={`${queues.documentProcessing.waiting} waiting`}
            alert={queues.documentProcessing.failed > 0 ? `${queues.documentProcessing.failed} failed` : undefined}
            note={`${queues.documentProcessing.processing} processing now`}
          />
          <Queue
            label="Company knowledge search setup"
            main={`${queues.knowledgeEmbeddings.waiting} waiting`}
            alert={queues.knowledgeEmbeddings.failed > 0 ? `${queues.knowledgeEmbeddings.failed} failed` : undefined}
          />
          <Queue label="Help articles to embed" main={`${queues.helpEmbeddings.waiting} waiting`} />
        </div>
      </section>

      <section className="panel">
        <h2 className="health-title">Background workers</h2>
        <ul className="health-workers">
          {report.workers.map((worker) => (
            <li key={worker.name} className="admin-row" data-worker={worker.name}>
              <div>
                <h3>{worker.label}</h3>
                <p className="small muted">
                  Runs {every(worker.everyMs)} · last success {ago(worker.lastSuccessAt, now)}
                  {worker.lastDurationMs !== null && ` · took ${worker.lastDurationMs < 1000 ? `${worker.lastDurationMs} ms` : `${(worker.lastDurationMs / 1000).toFixed(1)} s`}`}
                  {worker.lastFailureAt && ` · last failure ${ago(worker.lastFailureAt, now)}`}
                  {worker.consecutiveFailures > 0 && ` · ${worker.consecutiveFailures} failures in a row`}
                </p>
                {worker.lastError && worker.status === 'FAILING' && <p className="small health-error">{worker.lastError}</p>}
              </div>
              <span className={`health-pill health-${tone[worker.status]}`}>{statusText[worker.status]}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h2 className="health-title">Outside services</h2>
        <ul className="health-workers">
          <Service name="Mail (SMTP)" check={report.services.mail} configuredOnly />
          <Service name="Docling (document conversion)" check={report.services.docling} />
          <Service name="Gemini (AI and meaning search)" check={report.services.gemini} />
        </ul>
      </section>
    </>
  )
}

function Queue({ label, main, alert, note }: { label: string; main: string; alert?: string; note?: string }) {
  return (
    <div className="stat-card">
      <span>{label}</span>
      <strong>{main}</strong>
      {alert && <p className="health-error small">{alert}</p>}
      {note && <p className="small muted">{note}</p>}
    </div>
  )
}

function Service({ name, check, configuredOnly }: { name: string; check: ServiceCheck; configuredOnly?: boolean }) {
  const state = check.invalid
    ? { text: 'Settings invalid', tone: 'bad' }
    : !check.configured
      ? { text: 'Not set up', tone: 'quiet' }
      : configuredOnly
        ? { text: 'Configured', tone: 'good' }
        : check.reachable
          ? { text: `Reachable (${check.latencyMs} ms)`, tone: 'good' }
          : { text: 'Not reachable', tone: 'bad' }
  return (
    <li className="admin-row">
      <div>
        <h3>{name}</h3>
        {check.detail && <p className="small muted">{check.detail}</p>}
        {configuredOnly && check.configured && (
          <p className="small muted">Delivery problems show up as failed emails in the queue above.</p>
        )}
      </div>
      <span className={`health-pill health-${state.tone}`}>{state.text}</span>
    </li>
  )
}
