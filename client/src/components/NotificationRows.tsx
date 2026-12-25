import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { formatDate } from '@/types/ticketPresentation'
import { notificationText, notificationTypeLabels, type Notification } from '@/services/notifications.service'

const clock = (value: string) => new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(new Date(value))
const dayOf = (value: string) => new Date(value).toDateString()

function dayName(value: string) {
  const day = dayOf(value)
  const today = new Date()
  if (day === today.toDateString()) return 'Today'
  today.setDate(today.getDate() - 1)
  return day === today.toDateString() ? 'Yesterday' : formatDate(value)
}

export function NotificationRows({
  records,
  isRead,
  canOpen,
  onOpen,
  onRead,
  busy,
  byDay = false,
}: {
  records: Notification[]
  isRead: (record: Notification) => boolean
  canOpen: (record: Notification) => boolean
  onOpen: (record: Notification) => void
  onRead: (record: Notification) => void
  busy: boolean
  byDay?: boolean
}) {
  const groups: { day: string | null; records: Notification[] }[] = []
  for (const record of records) {
    const day = byDay ? dayName(record.createdAt) : null
    const last = groups.at(-1)
    if (last && last.day === day) last.records.push(record)
    else groups.push({ day, records: [record] })
  }
  return groups.map((group, index) => (
    <div key={`${group.day}-${index}`}>
      {group.day && (
        <h3 className="m-0 border-b border-border bg-surface-2 px-6 py-2 text-overline text-subtle-foreground uppercase max-sm:px-4">{group.day}</h3>
      )}
      <ul className="notification-list m-0 list-none p-0" aria-label={group.day ?? 'Latest notifications'}>
        {group.records.map((record) => {
          const read = isRead(record)
          const text: ReactNode = notificationText(record)
          return (
            <li
              key={record.id}
              className={cn(
                'relative flex min-w-0 items-start gap-3 border-b border-border py-3 pr-4 last:border-b-0',
                byDay ? 'pl-6 max-sm:pl-4' : 'pl-4',
                !read && 'notification-unread bg-surface-2',
              )}
            >
              <span aria-hidden="true" className={cn('mt-1.5 size-2 shrink-0 rounded-full', !read && 'bg-primary')} />
              <div className="grid min-w-0 flex-1 gap-0.5 [overflow-wrap:anywhere]">
                {canOpen(record) ? (
                  <button
                    type="button"
                    className={cn(
                      'notification-link cursor-pointer rounded-sm border-0 bg-transparent p-0 text-left text-small text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring',
                      !read && 'font-medium',
                    )}
                    disabled={busy}
                    onClick={() => onOpen(record)}
                  >
                    {text}
                  </button>
                ) : (
                  <p className={cn('m-0 text-small', !read && 'font-medium')}>{text}</p>
                )}
                <span className="text-caption text-muted-foreground">
                  <span className="sr-only">{read ? 'Read' : 'Unread'}. </span>
                  {byDay && `${notificationTypeLabels[record.type]} · `}
                  <time dateTime={record.createdAt}>{byDay ? clock(record.createdAt) : formatDate(record.createdAt, true)}</time>
                </span>
              </div>
              {!read && (
                <Button variant="link" size="sm" className="shrink-0 text-caption" disabled={busy} data-mark-read={record.id} onClick={() => onRead(record)}>
                  Mark read
                  <span className="sr-only">: {notificationTypeLabels[record.type]}</span>
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  ))
}
