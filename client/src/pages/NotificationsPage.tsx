import { useState } from 'react'
import { EmptyState } from '@/components/patterns/EmptyState'
import { PageHeader } from '@/components/patterns/PageHeader'
import { FilterTabs } from '@/components/patterns/FilterTabs'
import { Notice } from '@/components/patterns/Notice'
import { NotificationRows } from '@/components/NotificationRows'
import { TableCard } from '@/components/patterns/TableCard'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { Link, useNavigate } from 'react-router-dom'
import { BellRing } from 'lucide-react'
import { toast } from 'sonner'
import { useAppSelector } from '@/hooks/storeHooks'
import { useNumberedList } from '@/hooks/useNumberedList'
import { useListFilters } from '@/hooks/useListFilters'
import { useResource } from '@/hooks/useResource'
import { useNotificationChanges } from '@/hooks/useNotificationChanges'
import { Pagination } from '@/components/patterns/Pagination'
import { RefreshSurface } from '@/components/RefreshSurface'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import api, { getApiErrorMessage } from '@/services/api'
import {
  markAllNotificationsRead,
  markNotificationRead,
  notificationDestination,
  notificationTypeLabels,
  notificationTypesFor,
  type Notification,
  type NotificationType,
} from '@/services/notifications.service'

const getUnreadCount = (signal: AbortSignal) =>
  api
    .get<{ count: number }>('/notifications/unread-count', { signal })
    .then((response) => response.data.count)

export function NotificationsPage() {
  const role = useAppSelector((state) => state.auth.user?.role) ?? 'EMPLOYEE'
  const navigate = useNavigate()
  const filters = useListFilters()
  const types = notificationTypesFor(role)
  const status = ['unread', 'read'].includes(filters.get('status'))
    ? filters.get('status')
    : ''
  const requestedType = filters.get('type') as NotificationType
  const type = types.includes(requestedType) ? requestedType : ''
  const resource = useNumberedList<Notification>('/notifications', {
    status: status || undefined,
    type: type || undefined,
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
    if (resource.page === 1) {
      setReadIds(new Set())
      setStale(false)
      resource.reload()
    } else if (kind !== 'read') {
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
    <RefreshSurface busy={resource.refreshing}>
      <div className="grid gap-6">
        <PageHeader
          title="Notifications"
          description={<>{unread.data === undefined ? 'Updates about your requests and work.' : unreadCount ? `${unreadCount} unread` : 'You are all caught up.'}</>}
          actions={
            <>
              <Button asChild variant="secondary">
                <Link to="/profile/notifications">Email settings</Link>
              </Button>
              {!!unreadCount && (
                <Button variant="secondary" disabled={busy} onClick={() => void markAll()}>
                  {type ? 'Mark these read' : 'Mark all read'}
                </Button>
              )}
            </>
          }
        />
        {stale && (
          <Notice tone="info" role="status" className="notification-stale" action={<Button variant="secondary" size="sm" onClick={() => {
            resource.setPage(1)
            reload()
          }}>Show latest</Button>}>
            New notifications are available.
          </Notice>
        )}
        <TableCard>
          <div className="flex flex-wrap items-center justify-between gap-x-6 border-b border-border pr-6 max-sm:pr-0">
            <FilterTabs
              label="Read filter"
              className="border-b-0"
              value={status as '' | 'unread' | 'read'}
              options={[['', 'All'], ['unread', unreadCount ? `Unread · ${unreadCount}` : 'Unread'], ['read', 'Read']] as const}
              onChange={(value) => filters.set('status', value)}
            />
            <NativeSelect
              wrapperClassName="my-2 w-[220px] max-sm:mx-4 max-sm:w-full"
              aria-label="Notification type filter"
              value={type}
              onChange={(event) => filters.set('type', event.target.value)}
            >
              <option value="">All types</option>
              {types.map((value) => (
                <option key={value} value={value}>{notificationTypeLabels[value]}</option>
              ))}
            </NativeSelect>
          </div>
          {resource.loading && !resource.items.length ? (
            <div className="p-6"><LoadingState label="Loading notifications..." /></div>
          ) : resource.error && !resource.items.length ? (
            <div className="p-6"><ErrorState error={resource.error} onRetry={reload} /></div>
          ) : !resource.items.length ? (
            <div role="status">
              <EmptyState
                icon={BellRing}
                titleAs="h3"
                title={filtered ? 'No matching notifications' : 'No notifications yet'}
                description={filtered ? 'Try a different filter.' : 'Updates about your requests and work appear here.'}
              />
            </div>
          ) : (
            <NotificationRows
              byDay
              records={resource.items}
              isRead={isRead}
              canOpen={(record) => !!notificationDestination(record, role)}
              onOpen={(record) => void markOne(record, true)}
              onRead={(record) => void markOne(record, false)}
              busy={busy}
            />
          )}
          <Pagination page={resource.page} pageSize={resource.pageSize} total={resource.total} busy={resource.refreshing} onPageChange={resource.setPage} label="Notification pages" />
        </TableCard>
      </div>
    </RefreshSurface>
  )
}
