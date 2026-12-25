import { useEffect, useRef, useState } from 'react'
import { BellOff, MailCheck, Unlink } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Notice } from '@/components/patterns/Notice'
import { PublicAuthCard } from '@/components/PublicAuthCard'
import { Button } from '@/components/ui/button'
import api, { getApiErrorMessage } from '@/services/api'
import { notificationTypeLabels, notificationTypes, type NotificationType } from '@/services/notifications.service'

function readToken() {
  return new URLSearchParams(window.location.hash.slice(1)).get('token') ?? ''
}

function tokenType(token: string): NotificationType | null {
  try {
    const payload = token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')
    const { t } = JSON.parse(atob(payload)) as { t?: unknown }
    return notificationTypes.includes(t as NotificationType) ? (t as NotificationType) : null
  } catch {
    return null
  }
}

export function UnsubscribePage() {
  const [token] = useState(readToken)
  const type = tokenType(token)
  const [busy, setBusy] = useState<'type' | 'all' | null>(null)
  const [done, setDone] = useState<'type' | 'all' | null>(null)
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const label = type && notificationTypeLabels[type]

  useEffect(() => {
    window.history.replaceState(window.history.state, '', window.location.pathname)
  }, [])
  useEffect(() => {
    if (done || error) heading.current?.focus()
  }, [done, error])

  const unsubscribe = async (scope: 'type' | 'all') => {
    if (busy) return
    setBusy(scope)
    setError('')
    try {
      await api.post('/notifications/unsubscribe', { token, scope })
      setDone(scope)
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Could not unsubscribe. Please try again.'))
    } finally {
      setBusy(null)
    }
  }

  const invalid = !token || !type
  const card = done
    ? {
        icon: MailCheck,
        title: 'Done',
        description:
          done === 'all'
            ? 'No more notification emails. You still see updates in the app.'
            : `No more “${label}” emails. You still see these updates in the app.`,
      }
    : invalid
      ? { icon: Unlink, title: 'This link doesn’t work', description: 'Open it from the email again, or change this in your email settings.' }
      : { icon: BellOff, title: 'Stop these emails?', description: `Emails of the type “${label}”. You still see these updates in the app.` }
  return (
    <PublicAuthCard {...card} tone={done ? 'success' : 'primary'} headingRef={heading}>
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      <div className="grid gap-2">
        {done || invalid ? (
          <Button asChild><Link to="/profile#notification-settings">Email settings</Link></Button>
        ) : (
          <Button disabled={!!busy} onClick={() => void unsubscribe('type')}>{busy === 'type' ? 'Stopping…' : 'Stop these emails'}</Button>
        )}
        {!invalid && done !== 'all' && (
          <Button variant="secondary" disabled={!!busy} onClick={() => void unsubscribe('all')}>
            {busy === 'all' ? 'Stopping…' : 'Stop all notification emails'}
          </Button>
        )}
      </div>
      <p className="m-0 text-center text-caption text-muted-foreground">Account security emails are always sent.</p>
    </PublicAuthCard>
  )
}
