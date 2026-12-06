import '@/help.css'
import { useId, type ReactNode } from 'react'
import { DISABLED_BY_ADMINISTRATION } from '@/services/settings.service'

/**
 * Wraps a control that an administrator switched off: shows a tooltip
 * (disabled buttons don't show their own) and a screen-reader note.
 */
export function AdminDisabled({ off, children }: { off: boolean; children: ReactNode }) {
  const id = useId()
  if (!off) return <>{children}</>
  return (
    <span className="admin-disabled" title={DISABLED_BY_ADMINISTRATION} aria-describedby={id}>
      {children}
      <span id={id} className="sr-only">{DISABLED_BY_ADMINISTRATION}</span>
    </span>
  )
}
