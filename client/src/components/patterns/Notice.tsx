import type { ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'

export type NoticeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const TONES = {
  neutral: { icon: Info, box: 'bg-surface-2', color: 'text-muted-foreground' },
  info: { icon: Info, box: 'bg-info-soft', color: 'text-info' },
  success: { icon: CircleCheck, box: 'bg-success-soft', color: 'text-success' },
  warning: { icon: TriangleAlert, box: 'bg-warning-soft', color: 'text-warning' },
  danger: { icon: CircleAlert, box: 'bg-danger-soft', color: 'text-danger' },
} as const

export function Notice({
  tone = 'neutral',
  title,
  children,
  items,
  action,
  role,
  className,
}: {
  tone?: NoticeTone
  title?: ReactNode
  children?: ReactNode
  items?: ReactNode[]
  action?: ReactNode
  role?: 'alert' | 'status'
  className?: string
}) {
  const { icon: Icon, box, color } = TONES[tone]
  return (
    <div data-slot="notice" data-tone={tone} role={role} className={cn('flex flex-wrap items-start gap-x-4 gap-y-3 rounded-md px-3 py-2.5 text-small text-foreground', box, className)}>
      <div className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
        <Icon className={cn('mt-px size-4 shrink-0', color)} aria-hidden="true" />
        <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
          {title && <strong className="font-semibold">{title}</strong>}
          {children && <div>{children}</div>}
          {!!items?.length && (
            <ul className="m-0 grid list-disc gap-1.5 pl-4.5">
              {items.map((item, index) => <li key={index}>{item}</li>)}
            </ul>
          )}
        </div>
      </div>
      {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
    </div>
  )
}
