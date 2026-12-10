import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { BellRing } from 'lucide-react'
import { toast } from 'sonner'
import '@/notifications.css'
import { useAppSelector } from '@/hooks/storeHooks'
import { usePagedList } from '@/hooks/usePagedList'
import { useListFilters } from '@/hooks/useListFilters'
import { useResource } from '@/hooks/useResource'
import { useNotificationChanges } from '@/hooks/useNotificationChanges'
import { ListContinuation } from '@/components/ListContinuation'
import { RefreshSurface } from '@/components/RefreshSurface'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import api, { getApiErrorMessage } from '@/services/api'
import {
  markAllNotificationsRead,
  markNotificationRead,
  notificationDestination,
  notificationText,
  notificationTypeLabels,
  notificationTypesFor,
  type Notification,
  type NotificationType,
} from '@/services/notifications.service'
import { formatDate } from '@/types/ticketPresentation'

const readFilters = [
  ['', 'All'],
  ['unread', 'Unread'],
  ['read', 'Read'],
] as const

const getUnreadCount = (signal: AbortSignal) =>
  api
    .get<{ count: number }>('/notifications/unread-count', { signal })
    .then((response) => response.data.count)

export function NotificationsPage() {
  const role = useAppSelector((state) => state.auth.user?.role) ?? 'EMPLOYEE'
  const navigate = useNavigate()
  const filters = useListFilters()
  const types = notificationTypesFor(role)
  const status = readFilters.some(([value]) => value === filters.get('status'))
    ? filters.get('status')
    : ''
  const requestedType = filters.get('type') as NotificationType
  const type = types.includes(requestedType) ? requestedType : ''
  const resource = usePagedList<Notification>('/notifications', {
    status: status || undefined,
    type: type || undefined,
    limit: 25,
  })
  const unread = useResource(getUnreadCount)
  const [readIds, setReadIds] = useState<ReadonlySet<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState(false)
  const isRead = (record: Notification) =>
    !!record.readAt || readIds.has(record.id)
  const filtered = !!(status || type)

  const reload = () => {
    setReadIds(new Set())
    setStale(false)
    resource.reload()
    unread.reload()
  }

  useNotificationChanges((kind) => {
    void unread.refresh()
    if (!resource.hasPreviousPage) {
      setReadIds(new Set())
      setStale(false)
      resource.reload()
    } else if (kind !== 'read') {
      // Don't yank the user back to the top of a list they have paged into.
      setStale(true)
    }
  })

  const markOne = async (record: Notification, open: boolean) => {
    if (busy) return
    const target = open ? notificationDestination(record, role) : null
    if (isRead(record)) {
      if (target) navigate(target)
      return
    }
    setBusy(true)
    try {
      await markNotificationRead(record.id)
      setReadIds((previous) => new Set(previous).add(record.id))
      unread.reload()
      if (target) navigate(target)
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not update the notification.'))
    } finally {
      setBusy(false)
    }
  }

  const markAll = async () => {
    if (busy) return
    setBusy(true)
    try {
      await markAllNotificationsRead(type || undefined)
      toast.success('Notifications marked as read')
      reload()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not update notifications.'))
    } finally {
      setBusy(false)
    }
  }

  const unreadCount = unread.data ?? 0
  return (
    <RefreshSurface busy={!!(resource.loading && resource.items.length)}>
      <div className="ticket-workspace">
        <header className="page-heading">
          <div>
            <h1>Notifications</h1>
            <p className="muted">
              {unread.data === undefined
                ? 'Updates about your requests and work.'
                : unreadCount
                  ? `${unreadCount} unread`
                  : 'You are all caught up.'}
            </p>
          </div>
          <div className="button-row">
            <Link className="button secondary" to="/profile#notification-settings">
              Email settings
            </Link>
            {!!unreadCount && (
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => void markAll()}
              >
                {type ? 'Mark these read' : 'Mark all read'}
              </button>
            )}
          </div>
        </header>
        <section className="panel">
          {stale && (
            <div className="notification-stale" role="status">
              <span>New notifications are available.</span>
              <button className="button secondary" onClick={reload}>
                Show latest
              </button>
            </div>
          )}
          <div className="ticket-tabs" aria-label="Read filter">
            {readFilters.map(([value, label]) => (
              <button
                key={value || 'all'}
                className={status === value ? 'selected' : ''}
                aria-pressed={status === value}
                onClick={() => filters.set('status', value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="list-filters">
            <select
              aria-label="Notification type filter"
              value={type}
              onChange={(event) => filters.set('type', event.target.value)}
            >
              <option value="">All types</option>
              {types.map((value) => (
                <option key={value} value={value}>
                  {notificationTypeLabels[value]}
                </option>
              ))}
            </select>
          </div>
          {resource.loading && !resource.items.length ? (
            <LoadingState label="Loading notifications..." />
          ) : resource.error && !resource.items.length ? (
            <ErrorState error={resource.error} onRetry={reload} />
          ) : !resource.items.length ? (
            <div className="notification-empty" role="status">
              <span className="notification-empty-icon">
                <BellRing size={28} aria-hidden="true" />
              </span>
              <h3>
                {filtered ? 'No matching notifications' : 'No notifications yet'}
              </h3>
              <p>
                {filtered
                  ? 'Try a different filter.'
                  : 'Updates about your requests and work will appear here.'}
              </p>
            </div>
          ) : (
            <ul className="notification-list">
              {resource.items.map((record) => {
                const read = isRead(record)
                const destination = notificationDestination(record, role)
                return (
                  <li
                    key={record.id}
                    className={read ? '' : 'notification-unread'}
                  >
                    {destination ? (
                      <button
                        className="notification-link"
                        disabled={busy}
                        onClick={() => void markOne(record, true)}
                      >
                        {notificationText(record)}
                      </button>
                    ) : (
                      <p>{notificationText(record)}</p>
                    )}
                    <div className="notification-meta">
                      <span>{notificationTypeLabels[record.type]}</span>
                      <span>{read ? 'Read' : 'Unread'}</span>
                      <time dateTime={record.createdAt}>
                        {formatDate(record.createdAt, true)}
                      </time>
                      {!read && (
                        <button
                          className="text-button"
                          disabled={busy}
                          data-mark-read={record.id}
                          onClick={() => void markOne(record, false)}
                        >
                          Mark read
                          <span className="sr-only">: {notificationTypeLabels[record.type]}</span>
                        </button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          <ListContinuation resource={resource} />
        </section>
        <p className="quiet-note">
          Notifications stay in your history. Links use your current access.
        </p>
      </div>
    </RefreshSurface>
  )
}
