import type { ReactNode } from 'react'
import { AlertTriangle, CircleAlert, Info } from 'lucide-react'
import type { AnnouncementLevel } from '@/services/announcements.service'
import { cn } from '@/lib/utils'

const LOOKS: Record<AnnouncementLevel, { icon: typeof Info; box: string; color: string }> = {
  INFO: { icon: Info, box: 'bg-info-soft', color: 'text-info' },
  WARNING: { icon: AlertTriangle, box: 'bg-warning-soft', color: 'text-warning' },
  OUTAGE: { icon: CircleAlert, box: 'bg-danger-soft', color: 'text-danger' },
}

export function AnnouncementMessage({
  level,
  role,
  className,
  children,
  action,
}: {
  level: AnnouncementLevel
  role?: 'alert' | 'status'
  className?: string
  children: ReactNode
  action?: ReactNode
}) {
  const { icon: Icon, box, color } = LOOKS[level]
  return (
    <div className={cn(`announcement announcement-${level.toLowerCase()} flex min-h-9 items-start gap-2.5 px-3.5 py-2 text-foreground`, box, className)} role={role}>
      <Icon className={cn('mt-0.5 size-4 shrink-0', color)} aria-hidden="true" />
      <p className="m-0 min-w-0 flex-1 text-body font-medium [overflow-wrap:anywhere]">{children}</p>
      {action}
    </div>
  )
}
