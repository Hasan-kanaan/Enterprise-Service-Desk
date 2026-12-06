import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { BellOff, MailCheck } from 'lucide-react'
import { PublicAuthCard } from '@/components/PublicAuthCard'
import api, { getApiErrorMessage } from '@/services/api'
import {
  notificationTypeLabels,
  notificationTypes,
  type NotificationType,
} from '@/services/notifications.service'

function readToken() {
  return new URLSearchParams(window.location.hash.slice(1)).get('token') ?? ''
}

/** Reads the type from the token for display only; the server verifies it. */
function tokenType(token: string): NotificationType | null {
  try {
    const payload = token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')
    const { t } = JSON.parse(atob(payload)) as { t?: unknown }
    return notificationTypes.includes(t as NotificationType)
      ? (t as NotificationType)
      : null
  } catch {
    return null
  }
}

export function UnsubscribePage() {
  const [token] = useState(readToken)
  const type = tokenType(token)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<'type' | 'all' | null>(null)
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const label = type ? notificationTypeLabels[type].toLowerCase() : null

  useEffect(() => {
    // Keep the token out of history and screenshots once it has been read.
    window.history.replaceState(window.history.state, '', window.location.pathname)
  }, [])
  useEffect(() => {
    if (done || error) heading.current?.focus()
  }, [done, error])

  const unsubscribe = async (scope: 'type' | 'all') => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api.post('/notifications/unsubscribe', { token, scope })
      setDone(scope)
    } catch (failure) {
      setError(
        getApiErrorMessage(failure, 'Could not unsubscribe. Please try again.'),
      )
    } finally {
      setBusy(false)
    }
  }

  const invalid = !token || !type
  return (
    <PublicAuthCard>
      <div className={`public-auth-icon${done ? ' is-success' : ''}`}>
        {done ? <MailCheck aria-hidden="true" size={24} /> : <BellOff aria-hidden="true" size={24} />}
      </div>
      <header className="public-auth-heading">
        <h1 ref={heading} tabIndex={-1}>
          {done
            ? 'You are unsubscribed'
            : invalid
              ? 'This unsubscribe link is not valid'
              : 'Unsubscribe from emails'}
        </h1>
        <p>
          {done === 'all'
            ? 'You will no longer get notification emails. Updates still appear in your notifications when you sign in.'
            : done
              ? `You will no longer get emails about ${label}. Updates still appear in your notifications when you sign in.`
              : invalid
                ? 'Open the link from your email again, or turn emails off in your account settings.'
                : `Stop emails about ${label}? You can turn them back on at any time.`}
        </p>
      </header>
      {error && (
        <div className="error-state" role="alert">
          {error}
        </div>
      )}
      {done || invalid ? (
        <Link
          className="button primary public-auth-primary"
          to="/profile#notification-settings"
        >
          Email settings
        </Link>
      ) : (
        <>
          <button
            className="button primary public-auth-primary"
            disabled={busy}
            onClick={() => void unsubscribe('type')}
          >
            {busy ? 'Unsubscribing...' : 'Unsubscribe'}
          </button>
          <button
            className="button secondary public-auth-primary"
            disabled={busy}
            onClick={() => void unsubscribe('all')}
          >
            Stop all notification emails
          </button>
        </>
      )}
      {done === 'type' && (
        <button
          className="button secondary public-auth-primary"
          disabled={busy}
          onClick={() => void unsubscribe('all')}
        >
          Stop all notification emails
        </button>
      )}
      <p className="public-auth-note">
        Account security emails, such as password resets, are always sent.
      </p>
    </PublicAuthCard>
  )
}
