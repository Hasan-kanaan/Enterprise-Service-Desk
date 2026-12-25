import { formatDate } from '@/types/ticketPresentation'
import { TableCardHeader } from '@/components/patterns/TableCard'
import { EmptyState } from '@/components/patterns/EmptyState'
import { SettingsFooter } from '@/components/settings/SettingsUI'
import { Badge } from '@/components/ui/badge'
import { SkeletonState } from './Skeleton'
import { Notice } from './patterns/Notice'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import api from '@/services/api'
import { logout } from '@/services/auth.service'
import { useConfirm } from '@/components/ConfirmDialog'
import { Button } from '@/components/ui/button'

type Session = {
  id: string
  createdAt: string
  lastUsedAt: string
  deviceLabel: string | null
  current: boolean
}

const SHOWN = 4

export function SessionsPanel() {
  const [all, setAll] = useState(false)
  const [sessions, setSessions] = useState<Session[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [confirm, confirmDialog] = useConfirm()
  useEffect(() => {
    let active = true
    api
      .get<Session[]>('/auth/sessions')
      .then(({ data }) => {
        if (active) {
          setSessions(data)
          setError('')
        }
      })
      .catch(() => {
        if (active) setError('Could not load sessions. Please retry.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [revision])
  async function revoke(session?: Session) {
    if (busy) return
    if (
      !(await confirm({
        title: session
          ? session.current
            ? 'Sign out here?'
            : 'Sign out this session?'
          : 'Sign out everywhere else?',
        body: session?.current
          ? 'You will need to sign in again here.'
          : 'They will need to sign in again.',
        confirmLabel: session ? 'Sign out' : 'Sign out all',
      }))
    )
      return
    setBusy(true)
    setError('')
    try {
      if (session?.current) {
        await logout()
        return
      }
      if (session) await api.delete(`/auth/sessions/${session.id}`)
      else await api.post('/auth/sessions/logout-others')
      toast.success(
        session ? 'Session signed out' : 'Other sessions signed out',
      )
      setRevision((value) => value + 1)
    } catch {
      setError('Could not sign out sessions. Please retry.')
      toast.error('Could not sign out sessions. Please retry.')
    } finally {
      setBusy(false)
    }
  }
  const ordered = [...sessions].sort((a, b) => Number(b.current) - Number(a.current))
  const visible = all ? ordered : ordered.slice(0, SHOWN)
  const hidden = ordered.length - visible.length
  return (
    <section aria-labelledby="sessions-heading" className="min-w-0 overflow-hidden rounded-lg border border-border bg-card">
      {confirmDialog}
      <TableCardHeader
        title="Where you’re signed in"
        titleId="sessions-heading"
        description={<>Names and times are approximate; times in {Intl.DateTimeFormat().resolvedOptions().timeZone}.</>}
      />
      {loading && !sessions.length && <SkeletonState count={2} label="Loading sessions..." />}
      {error && (
        <Notice
          tone="danger"
          role="alert"
          className="mx-6 my-4 max-sm:mx-4"
          action={
            <Button
              variant="link"
              type="button"
              onClick={() => {
                setLoading(true)
                setRevision((value) => value + 1)
              }}
            >
              Try again
            </Button>
          }
        >
          {error}
        </Notice>
      )}
      {!loading && !error && sessions.length === 0 && (
        <EmptyState titleAs="p" title="No active sessions." className="py-8" />
      )}
      <ul className="session-list m-0 list-none p-0">
        {visible.map((session) => (
          <li key={session.id} className="flex items-center justify-between gap-4 border-b border-border px-6 py-3.5 last:border-b-0 max-sm:px-4">
            <div className="session-metadata grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
              <h3 className="m-0 flex flex-wrap items-center gap-2 text-body font-medium">
                {session.deviceLabel ?? 'Browser session'}
                {session.current && <Badge tone="success">This device</Badge>}
              </h3>
              <p className="m-0 text-caption text-muted-foreground">
                Signed in {formatDate(session.createdAt, true)} · Last active {formatDate(session.lastUsedAt, true)}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className={cn('shrink-0 max-sm:min-h-11', session.current && 'session-current-logout')}
              aria-label={session.current ? 'Sign out here' : `Sign out: ${session.deviceLabel ?? 'Browser session'}`}
              disabled={busy}
              onClick={() => void revoke(session)}
            >
              Sign out
            </Button>
          </li>
        ))}
      </ul>
      {(hidden > 0 || sessions.some((session) => !session.current)) && (
        <SettingsFooter note={hidden > 0 && <Button variant="link" type="button" onClick={() => setAll(true)}>Show {hidden} more</Button>}>
          {sessions.some((session) => !session.current) && (
            <Button variant="secondary" type="button" disabled={busy || loading} onClick={() => void revoke()}>
              Sign out everywhere else
            </Button>
          )}
        </SettingsFooter>
      )}
    </section>
  )
}
