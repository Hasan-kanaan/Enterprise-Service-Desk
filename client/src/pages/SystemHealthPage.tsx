import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Notice } from '@/components/patterns/Notice'
import { StatCard } from '@/components/patterns/StatCard'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { PageHeader } from '@/components/patterns/PageHeader'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { useResource } from '@/hooks/useResource'
import { toast } from 'sonner'
import { getApiErrorMessage } from '@/services/api'
import {
  getSystemHealth,
  startBackup,
  type BackupHealth,
  type ServiceCheck,
  type SystemHealth,
  type WorkerStatus,
} from '@/services/system-health.service'
import { Button } from '@/components/ui/button'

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
type HealthTone = 'good' | 'bad' | 'warn' | 'quiet'
const tone: Record<WorkerStatus, HealthTone> = {
  OK: 'good',
  RUNNING: 'good',
  FAILING: 'bad',
  LATE: 'bad',
  STUCK: 'bad',
  WAITING: 'quiet',
  DISABLED: 'quiet',
}

function ago(value: string | null, now: number) {
  if (!value) return 'never'
  const seconds = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000))
  if (seconds < 60) return `${seconds} s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`
  if (seconds < 172800) return `${Math.round(seconds / 3600)} h ago`
  return `${Math.round(seconds / 86400)} days ago`
}
const every = (ms: number) => (ms < 60_000 ? `Every ${ms / 1000} s` : `Every ${ms / 60_000} min`)
const duration = (seconds: number) =>
  seconds < 3600
    ? `${Math.round(seconds / 60)} min`
    : seconds < 172800
      ? `${Math.round(seconds / 3600)} h`
      : `${Math.round(seconds / 86400)} days`

export function SystemHealthPage() {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), REFRESH_MS)
    return () => clearInterval(timer)
  }, [])
  const resource = useResource(getSystemHealth, 0, tick)
  const report = resource.data
  return (
    <div className="ticket-workspace grid gap-6">
      <PageHeader
        title="System health"
        description="Refreshes every 30 seconds."
        actions={
          <Button variant="secondary" type="button" onClick={resource.reload} disabled={resource.loading}>
            <RefreshCw aria-hidden="true" />
            Check now
          </Button>
        }
      />
      {!report && resource.loading ? (
        <LoadingState label="Checking the system..." />
      ) : !report ? (
        <ErrorState error={resource.error} onRetry={resource.reload} resourceName="system health" />
      ) : (
        <HealthReport report={report} onChange={resource.reload} />
      )}
    </div>
  )
}

function HealthReport({ report, onChange }: { report: SystemHealth; onChange: () => void }) {
  const now = new Date(report.checkedAt).getTime()
  const { queues, services, backup } = report
  const problems = [
    ...(backup.alert ? [`Database backup: ${backupProblem(backup)}`] : []),
    ...(backup.storage.warning ? ['Backups would take more than 4 GB of storage'] : []),
    ...report.workers
      .filter((worker) => tone[worker.status] === 'bad')
      .map((worker) => `${worker.label}: ${statusText[worker.status].toLowerCase()}`),
    ...(
      [
        ['Mail', services.mail],
        ['Docling', services.docling],
        ['Gemini', services.gemini],
        ['Valkey', services.valkey],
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
      {!report.database.ok ? (
        <Notice tone="danger" role="status" title="The database is not answering">The rest of this page may be out of date.</Notice>
      ) : problems.length ? (
        <Notice
          tone="danger"
          role="status"
          title={`${problems.length} ${problems.length === 1 ? 'thing needs' : 'things need'} attention`}
          items={problems}
        />
      ) : (
        <Notice tone="success" role="status" title="Everything is running">Workers, queues, backup and outside services.</Notice>
      )}

      <section className="grid gap-3" aria-labelledby="queues-title">
        <h2 id="queues-title" className="m-0 text-h2">Waiting in line</h2>
        <div className="grid grid-cols-2 gap-3 max-md:[&>:last-child]:col-span-2 md:grid-cols-5">
          <Queue label="Ticket emails" waiting={queues.emails.waiting} failed={queues.emails.failed} note={`${queues.emails.sentLast24h} sent in 24 h`} />
          <Queue label="Activation emails" waiting={queues.invitations.waiting} failed={queues.invitations.failed} note="From imports" />
          <Queue
            label="Documents"
            waiting={queues.documentProcessing.waiting}
            failed={queues.documentProcessing.failed}
            note={`${queues.documentProcessing.processing} being processed`}
          />
          <Queue
            label="Knowledge search setup"
            waiting={queues.knowledgeEmbeddings.waiting}
            failed={queues.knowledgeEmbeddings.failed}
            note={queues.knowledgeEmbeddings.delayed ? `Paused${queues.knowledgeEmbeddings.delayReason ? `: ${queues.knowledgeEmbeddings.delayReason}` : ''}` : undefined}
          />
          <Queue label="Help articles" waiting={queues.helpEmbeddings.waiting} note="To prepare for search" />
        </div>
      </section>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <HealthCard title="Background workers">
          {report.workers.map((worker) => (
            <HealthRow
              key={worker.name}
              data-worker={worker.name}
              title={worker.label}
              tone={tone[worker.status]}
              status={statusText[worker.status]}
              error={[
                (worker.status === 'FAILING' || worker.consecutiveFailures > 0) && worker.lastError,
                worker.consecutiveFailures > 0 && `${worker.consecutiveFailures} ${worker.consecutiveFailures === 1 ? 'failure' : 'failures'} in a row`,
              ].filter(Boolean).join(' · ')}
            >
              {every(worker.everyMs)} · Last success {ago(worker.lastSuccessAt, now)}
              {worker.lastDurationMs !== null && ` · Took ${worker.lastDurationMs < 1000 ? `${worker.lastDurationMs} ms` : `${(worker.lastDurationMs / 1000).toFixed(1)} s`}`}
              {worker.lastFailureAt && ` · Last failure ${ago(worker.lastFailureAt, now)}`}
            </HealthRow>
          ))}
        </HealthCard>
        <div className="grid gap-5">
          <BackupPanel backup={backup} now={now} onChange={onChange} />
          <HealthCard title="Outside services">
            <Service name="Mail" check={services.mail} note="Checked by signing in, without sending mail." />
            <Service name="Docling, document conversion" check={services.docling} />
            <Service name="Gemini, AI and search" check={services.gemini} />
            <Service name="Valkey, shared sign-in and request limits" check={services.valkey} />
          </HealthCard>
        </div>
      </div>

      <p className="m-0 text-caption text-muted-foreground">
        Checked {new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' }).format(now)} · Server up {duration(report.server.uptimeSeconds)} ·{' '}
        {report.server.memoryMb} MB memory · Node {report.server.nodeVersion}
        {report.database.ok && ` · Database answered in ${report.database.latencyMs} ms`}
      </p>
    </>
  )
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`
}

function backupProblem(backup: BackupHealth) {
  if (backup.problem) return backup.problem
  if (backup.lastRun?.status === 'FAILED') return 'the last backup failed'
  if (!backup.lastSuccess) return 'no backup has succeeded yet'
  return 'no successful backup in the last 26 hours'
}

const clockTime = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
const dateTime = (value: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))

function BackupPanel({ backup, now, onChange }: { backup: BackupHealth; now: number; onChange: () => void }) {
  const [starting, setStarting] = useState(false)
  const busy = starting || backup.running
  const backUpNow = async () => {
    setStarting(true)
    try {
      await startBackup()
      toast.success('Backup started. This page shows the result when it finishes.')
      onChange()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not start a backup.'))
    } finally {
      setStarting(false)
    }
  }
  const { storage } = backup
  const state: { text: string; tone: HealthTone } = backup.running
    ? { text: 'Running now', tone: 'good' }
    : backup.alert
      ? { text: backup.problem ? 'Not working' : backup.lastRun?.status === 'FAILED' ? 'Failed' : 'Overdue', tone: 'bad' }
      : { text: 'Working', tone: 'good' }
  return (
    <HealthCard
      title="Database backup"
      actions={
        <Button variant="secondary" size="sm" type="button" title={backup.configured ? undefined : 'Backups are not set up on the server yet'} onClick={() => void backUpNow()} disabled={busy || !backup.configured}>
          {busy ? 'Backing up…' : 'Back up now'}
        </Button>
      }
    >
      <HealthRow
        data-backup="status"
        title="Daily backup"
        tone={state.tone}
        status={state.text}
        error={[...new Set([backup.alert && backupProblem(backup), backup.lastRun?.status === 'FAILED' && backup.lastRun.error])].filter(Boolean).join(' · ')}
      >
        <span className="block">
          {backup.lastSuccess
            ? `Last success ${ago(backup.lastSuccess.finishedAt, now)} · ${formatBytes(backup.lastSuccess.sizeBytes)} · ${backup.lastSuccess.objectName}`
            : 'Never succeeded'}
          {backup.nextRunAt && ` · Next run ${dateTime(backup.nextRunAt)}`}
        </span>
        <span className="block">
          {backup.target}
          {backup.keyId && ` · Key ${backup.keyId}`} ·{' '}
          {backup.enabled ? `Daily at ${clockTime(backup.timeMinute)} (${backup.timezone})` : 'Switched off in settings'}
        </span>
      </HealthRow>
      <HealthRow
        data-backup="verify"
        title="Last restore test"
        tone={!backup.lastVerify ? 'quiet' : backup.lastVerify.ok ? 'good' : 'bad'}
        status={!backup.lastVerify ? 'Not tested' : backup.lastVerify.ok ? 'Passed' : 'Failed'}
      >
        {backup.lastVerify
          ? `${ago(backup.lastVerify.verifiedAt, now)} · ${backup.lastVerify.message ?? ''}`
          : 'Never tested. Run backup:verify from a terminal.'}
      </HealthRow>
      <HealthRow data-backup="tools" title="Backup tool" tone={backup.tools.ok ? 'good' : 'bad'} status={backup.tools.ok ? 'Ready' : 'Missing'}>
        {backup.tools.pgDump ? `pg_dump ${backup.tools.pgDump} · ` : ''}
        {backup.tools.message}
      </HealthRow>
      <HealthRow
        data-backup="storage"
        title="Storage"
        tone={storage.warning ? 'warn' : 'good'}
        status={storage.warning ? 'Near the limit' : 'Within the free tier'}
        error={storage.warning ? 'Kept backups would pass 4 GB of the free 5 GB. Keep them for less time, or move to paid storage.' : undefined}
      >
        {storage.retainedCount} kept, {formatBytes(storage.retainedBytes)}. A full set of daily and weekly backups would take{' '}
        {formatBytes(storage.projectedBytes)}.
        {storage.fitInLimit !== null && ` About ${storage.fitInLimit.toLocaleString()} of this size fit in the free 5 GB.`}
      </HealthRow>
    </HealthCard>
  )
}

function Queue({ label, waiting, failed = 0, note }: { label: string; waiting: number; failed?: number; note?: string }) {
  return (
    <StatCard label={label} value={waiting} note={note}>
      {failed > 0 && <span className="text-caption font-medium text-danger">{failed} failed</span>}
    </StatCard>
  )
}

function Service({ name, check, note }: { name: string; check: ServiceCheck; note?: string }) {
  const state: { text: string; tone: HealthTone } = check.invalid
    ? { text: 'Settings invalid', tone: 'bad' }
    : !check.configured
      ? { text: 'Not set up', tone: 'quiet' }
      : check.reachable
        ? { text: `Reachable, ${check.latencyMs} ms`, tone: 'good' }
        : check.reachable === false
          ? { text: 'Not reachable', tone: 'bad' }
          : { text: 'Not checked', tone: 'quiet' }
  return (
    <HealthRow title={name} tone={state.tone} status={state.text}>
      {[check.detail, check.configured && note].filter(Boolean).join(' · ')}
    </HealthRow>
  )
}

function HealthCard({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <TableCard role="region" aria-label={title}>
      <TableCardHeader title={title} actions={actions} className="min-h-14 py-2.5" />
      <ul className="m-0 list-none p-0">{children}</ul>
    </TableCard>
  )
}

const badgeTones = { good: 'success', warn: 'warning', bad: 'danger', quiet: 'neutral' } as const

function HealthRow({
  title,
  tone,
  status,
  error,
  children,
  ...props
}: {
  title: string
  tone: HealthTone
  status: string
  error?: string
  children?: ReactNode
} & Omit<ComponentProps<'li'>, 'title'>) {
  return (
    <li className="flex items-center justify-between gap-4 border-b border-border px-6 max-sm:px-4 py-3 last:border-b-0" {...props}>
      <div className="grid min-w-0 gap-0.5 text-caption text-muted-foreground [overflow-wrap:anywhere]">
        <h3 className="m-0 text-small font-medium text-foreground">{title}</h3>
        {children && <div>{children}</div>}
        {error && <p className="m-0 text-danger">{error}</p>}
      </div>
      <Badge tone={badgeTones[tone]}>{status}</Badge>
    </li>
  )
}
