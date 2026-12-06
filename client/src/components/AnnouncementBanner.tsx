import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Info, OctagonAlert, X } from 'lucide-react'
import {
  ANNOUNCEMENTS_CHANGED,
  getActiveAnnouncements,
  type ActiveAnnouncement,
} from '@/services/announcements.service'

const REFRESH_MS = 60_000
const dismissKey = (a: ActiveAnnouncement) => `announcement-dismissed:${a.id}:${a.updatedAt}`
const icons = { INFO: Info, WARNING: AlertTriangle, OUTAGE: OctagonAlert }

function dismissed(a: ActiveAnnouncement) {
  try {
    return localStorage.getItem(dismissKey(a)) === '1'
  } catch {
    return false
  }
}

/**
 * Company-wide notices from administration, e.g. "Email is down, we're on it".
 * Refreshes every minute and when the tab regains focus. Only information
 * notices can be dismissed; warnings and outages stay until they end.
 */
export function AnnouncementBanner() {
  const [items, setItems] = useState<ActiveAnnouncement[]>([])
  const [, setHidden] = useState(0)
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
  const visible = items.filter((a) => a.level !== 'INFO' || !dismissed(a))
  if (!visible.length) return null
  return (
    <section className="announcements" aria-label="Announcements">
      {visible.map((a) => {
        const Icon = icons[a.level]
        return (
          <div
            key={a.id}
            className={`announcement announcement-${a.level.toLowerCase()}`}
            role={a.level === 'OUTAGE' ? 'alert' : 'status'}
          >
            <Icon size={18} aria-hidden="true" />
            <p>{a.message}</p>
            {a.level === 'INFO' && (
              <button
                type="button"
                className="icon-button"
                aria-label="Dismiss announcement"
                onClick={() => {
                  try {
                    localStorage.setItem(dismissKey(a), '1')
                  } catch {
                    /* storage blocked: hide for this view only */
                    setItems((all) => all.filter((x) => x.id !== a.id))
                  }
                  setHidden((n) => n + 1)
                }}
              >
                <X size={16} />
              </button>
            )}
          </div>
        )
      })}
    </section>
  )
}
