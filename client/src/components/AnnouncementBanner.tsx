import { useCallback, useEffect, useState } from 'react'
import { X } from 'lucide-react'
import {
  ANNOUNCEMENTS_CHANGED,
  getActiveAnnouncements,
  type ActiveAnnouncement,
} from '@/services/announcements.service'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { AnnouncementMessage } from './AnnouncementMessage'

const REFRESH_MS = 60_000
const SHOWN_AT_ONCE = 3
const dismissKey = (a: ActiveAnnouncement) => `announcement-dismissed:${a.id}:${a.updatedAt}`

function dismissed(a: ActiveAnnouncement) {
  try {
    return localStorage.getItem(dismissKey(a)) === '1'
  } catch {
    return false
  }
}

export function AnnouncementBanner() {
  const [items, setItems] = useState<ActiveAnnouncement[]>([])
  const [, setHidden] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const load = useCallback(() => {
    getActiveAnnouncements().then(
      (list) => setItems(Array.isArray(list) ? list : []),
      () => undefined,
    )
  }, [])
  useEffect(() => {
    load()
    const timer = window.setInterval(load, REFRESH_MS)
    const onVisible = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener(ANNOUNCEMENTS_CHANGED, load)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener(ANNOUNCEMENTS_CHANGED, load)
    }
  }, [load])
  const visible = items.filter((a) => a.level !== 'INFO' || !dismissed(a)).slice(0, SHOWN_AT_ONCE)
  if (!visible.length) return null
  return (
    <section className="announcements grid" aria-label="Announcements">
      {visible.map((a, index) => (
        <AnnouncementMessage
          key={a.id}
          level={a.level}
          role={a.level === 'OUTAGE' ? 'alert' : 'status'}
          className={cn('px-4 sm:px-10', index > 0 && !expanded && 'max-sm:hidden')}
          action={
            a.level === 'INFO' && (
              <Button
                type="button"
                variant="ghost"
                size="icon-touch"
                className="-my-3 -mr-3"
                aria-label="Dismiss announcement"
                onClick={() => {
                  try {
                    localStorage.setItem(dismissKey(a), '1')
                  } catch {
                    setItems((all) => all.filter((x) => x.id !== a.id))
                  }
                  setHidden((n) => n + 1)
                }}
              >
                <X aria-hidden="true" />
              </Button>
            )
          }
        >
          {a.message}
        </AnnouncementMessage>
      ))}
      {visible.length > 1 && (
        <Button type="button" variant="link" className="justify-self-start px-4 sm:hidden" aria-expanded={expanded} onClick={() => setExpanded((open) => !open)}>
          {expanded ? 'Show fewer announcements' : `Show ${visible.length - 1} more`}
        </Button>
      )}
    </section>
  )
}
