import { toast } from 'sonner'
import { getApiErrorMessage } from '@/services/api'
import { Bell, BellRing } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useResource } from '@/hooks/useResource'
import { useNotificationChanges } from '@/hooks/useNotificationChanges'
import type { UserRole } from '@/types/auth'
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationDestination,
  type Notification,
} from '@/services/notifications.service'
import { ErrorState, LoadingState } from './TicketUI'
import { Modal } from './Modal'
import { NotificationRows } from './NotificationRows'
import { EmptyState } from './patterns/EmptyState'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useMediaQuery } from '@/hooks/useMediaQuery'

export function NotificationBell({ role }: { role: UserRole }) {
  const resource = useResource(getNotifications)
  const { reload } = resource
  useNotificationChanges(() => void resource.refresh())
  const phone = useMediaQuery('(max-width: 639px)')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const navigate = useNavigate()
  useEffect(() => {
    window.addEventListener('service-desk:mutation', reload)
    return () => window.removeEventListener('service-desk:mutation', reload)
  }, [reload])
  const refresh = () => {
    setError(undefined)
    reload()
  }
  const destination = (record: Notification) =>
    notificationDestination(record, role)
  const mark = async (record?: Notification, open = false) => {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      if (record) await markNotificationRead(record.id)
      else await markAllNotificationsRead()
      reload()
      const target = record && open ? destination(record) : null
      if (!target) toast.success(record ? 'Notification marked as read' : 'Notifications marked as read')
      if (target) {
        setOpen(false)
        navigate(target)
      }
    } catch (failure) {
      setError(failure)
      toast.error(getApiErrorMessage(failure, 'Could not update notifications.'))
    } finally {
      setBusy(false)
    }
  }
  const records = resource.data?.records ?? []
  const change = (next: boolean) => {
    if (next) refresh()
    setOpen(next)
  }
  const trigger = (
    <Button
      variant="ghost"
      size="icon-touch"
      className="notification-bell"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={phone ? () => change(true) : undefined}
    >
      <Bell aria-hidden="true" />
      <span className="sr-only">Notifications</span>
      {!!resource.data?.unread && (
        <span className="notification-badge absolute top-1 right-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-primary-foreground">
          {resource.data.unread > 99 ? '99+' : resource.data.unread}
          <span className="sr-only"> unread</span>
        </span>
      )}
      {!!resource.error && (
        <span aria-label="Notifications unavailable" className="absolute top-1 right-1 text-caption font-semibold text-danger">!</span>
      )}
    </Button>
  )
  const markAll = !!resource.data?.unread && (
    <Button variant="link" className="text-small" disabled={busy} onClick={() => void mark()}>Mark all read</Button>
  )
  const list = (
    <>
      {!!error && <div className="p-4"><ErrorState error={error} onRetry={refresh} /></div>}
      {resource.loading && !resource.data ? (
        <div className="p-4"><LoadingState label="Loading notifications..." /></div>
      ) : resource.error ? (
        <div className="p-4"><ErrorState error={resource.error} onRetry={refresh} /></div>
      ) : records.length ? (
        <NotificationRows
          records={records}
          isRead={(record) => !!record.readAt}
          canOpen={(record) => !!destination(record)}
          onOpen={(record) => void mark(record, true)}
          onRead={(record) => void mark(record)}
          busy={busy}
        />
      ) : (
        <div className="notification-empty" role="status">
          <EmptyState icon={BellRing} titleAs="h3" title="No notifications yet" description="Updates about your requests and work appear here." className="py-10" />
        </div>
      )}
    </>
  )
  const viewAll = records.length > 0 && (
    <Link
      className="flex min-h-11 shrink-0 items-center justify-center border-t border-border text-label text-primary no-underline outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      to="/notifications"
      onClick={() => setOpen(false)}
    >
      View all notifications
    </Link>
  )
  if (phone)
    return (
      <>
        {trigger}
        {open && (
          <Modal title="Notifications" presentation="drawer" width={640} onClose={() => setOpen(false)} busy={busy}>
            <div className="!mx-0 !-mt-6 !mb-0 grid">
              {markAll && <div className="border-b border-border px-4 py-2.5">{markAll}</div>}
              {list}
              {viewAll}
            </div>
          </Modal>
        )}
      </>
    )
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="end" className="flex max-h-[calc(100svh-80px)] w-[400px] flex-col overflow-hidden p-0" aria-labelledby="notification-bell-title">
        <div className="flex min-h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
          <h2 id="notification-bell-title" className="m-0 text-h2">Notifications</h2>
          {markAll}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto" aria-busy={resource.loading}>{list}</div>
        {viewAll}
      </PopoverContent>
    </Popover>
  )
}
