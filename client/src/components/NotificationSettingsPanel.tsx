import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import {
  getNotificationPreferences,
  notificationEmailDescriptions,
  notificationTypeLabels,
  updateNotificationPreferences,
  type NotificationType,
} from '@/services/notifications.service'
import { ErrorState, LoadingState } from './TicketUI'
import '@/notifications.css'

export function NotificationSettingsPanel() {
  const resource = useResource(getNotificationPreferences)
  const [draft, setDraft] = useState<Partial<Record<NotificationType, boolean>>>({})
  const [busy, setBusy] = useState(false)
  const section = useRef<HTMLElement>(null)
  const { hash } = useLocation()
  useEffect(() => {
    if (hash === '#notification-settings') section.current?.scrollIntoView()
  }, [hash])

  const saved = resource.data ?? []
  const value = (type: NotificationType, fallback: boolean) => draft[type] ?? fallback
  const changed = saved.filter(({ type, email }) => value(type, email) !== email)
  const allOn = saved.every(({ type, email }) => value(type, email))

  const save = async () => {
    if (!changed.length || busy) return
    setBusy(true)
    try {
      await updateNotificationPreferences(
        changed.map(({ type, email }) => ({ type, email: value(type, email) })),
      )
      await resource.refresh()
      setDraft({})
      toast.success('Email settings saved')
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not save email settings.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      ref={section}
      id="notification-settings"
      className="panel detail-body space-y-4"
      aria-labelledby="notification-settings-heading"
    >
      <h2 id="notification-settings-heading" className="font-semibold">
        Email notifications
      </h2>
      <p className="quiet-note">
        Choose which updates are also sent to your email. Everything still
        appears in your notifications. Emails wait two minutes and are skipped
        if you have already read the update here. Account security emails are
        always sent.
      </p>
      {resource.loading && !resource.data ? (
        <LoadingState label="Loading email settings..." />
      ) : resource.error && !resource.data ? (
        <ErrorState error={resource.error} onRetry={resource.reload} />
      ) : (
        <>
          <ul className="notification-settings">
            {saved.map(({ type, email }) => (
              <li key={type}>
                <label>
                  <input
                    type="checkbox"
                    checked={value(type, email)}
                    disabled={busy}
                    onChange={(event) =>
                      setDraft((previous) => ({
                        ...previous,
                        [type]: event.target.checked,
                      }))
                    }
                  />
                  <span>
                    <strong>{notificationTypeLabels[type]}</strong>
                    <span className="muted">
                      {notificationEmailDescriptions[type]}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="button-row">
            <button
              className="button primary"
              disabled={busy || !changed.length}
              onClick={() => void save()}
            >
              {busy ? 'Saving...' : 'Save email settings'}
            </button>
            <button
              className="button secondary"
              disabled={busy}
              onClick={() =>
                setDraft(
                  Object.fromEntries(saved.map(({ type }) => [type, !allOn])),
                )
              }
            >
              {allOn ? 'Turn all off' : 'Turn all on'}
            </button>
          </div>
        </>
      )}
    </section>
  )
}
