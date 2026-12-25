import { useId, type ComponentProps, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { cn } from '@/lib/utils'

export function SettingsSection({
  id,
  title,
  description,
  locked,
  children,
}: {
  id: string
  title: string
  description?: ReactNode
  locked?: boolean
  children: ReactNode
}) {
  return (
    <Card id={id} className="overflow-hidden" role="region" aria-labelledby={`${id}-title`}>
      <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4 max-sm:px-4">
        <div className="grid gap-0.5">
          <h2 id={`${id}-title`} className="m-0 text-h2">{title}</h2>
          {description && <p className="m-0 text-caption text-muted-foreground">{description}</p>}
        </div>
        {locked && (
          <span className="inline-flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground">
            <Lock className="size-3.5" aria-hidden="true" />
            Super admin only
          </span>
        )}
      </div>
      <div className="grid">{children}</div>
    </Card>
  )
}

export function SettingsBlock({ title, className, children }: { title?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn('grid gap-4 px-6 py-5 max-sm:px-4 not-first:border-t not-first:border-border', className)}>
      {title && <h3 className="m-0 text-label font-semibold">{title}</h3>}
      {children}
    </div>
  )
}

export function SettingsFooter({ note, children }: { note?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border bg-surface-2 px-6 py-3 max-sm:px-4">
      {note && <span className="mr-auto text-caption text-muted-foreground">{note}</span>}
      {children}
    </div>
  )
}

export function SettingRow({ title, description, children }: { title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-border px-6 py-3.5 last:border-b-0 max-sm:px-4">
      <div className="grid min-w-0 gap-0.5">
        <span className="text-body font-medium">{title}</span>
        {description && <span className="text-caption text-muted-foreground">{description}</span>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function NumberSetting({
  label,
  unit,
  hint,
  inputClassName,
  error,
  ...input
}: {
  label: string
  unit?: ReactNode
  hint?: ReactNode
  inputClassName?: string
  error?: string
} & ComponentProps<'input'>) {
  const errorId = useId()
  return (
    <label className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 border-b border-border px-6 py-3.5 last:border-b-0 max-sm:gap-x-4 max-sm:px-4">
      <span className="grid gap-0.5">
        <span className="text-body font-medium">{label}</span>
        {hint && <span className="text-caption text-muted-foreground">{hint}</span>}
        {error && <span id={errorId} className="text-caption text-danger">{error}</span>}
      </span>
      <span className="grid grid-cols-[auto_72px] items-center gap-2 max-sm:grid-cols-[auto_auto] text-small text-muted-foreground">
        <Input
          aria-label={label}
          className={cn('w-[90px] text-right tabular-nums max-sm:w-[76px]', inputClassName)}
          aria-describedby={error ? errorId : undefined}
          {...input}
        />
        {unit}
      </span>
    </label>
  )
}

export function SettingsNav({ sections, active }: { sections: readonly (readonly [string, string])[]; active: string }) {
  const navigate = useNavigate()
  return (
    <>
      <nav aria-label="Settings sections" className="hidden lg:block">
        <ul className="sticky top-6 m-0 grid list-none gap-0.5 p-0">
          {sections.map(([id, label]) => (
            <li key={id}>
              <Link
                to={`#${id}`}
                aria-current={active === id ? 'page' : undefined}
                className={cn(
                  'flex min-h-9 items-center rounded-r-md border-l-2 border-transparent px-3 text-label text-muted-foreground no-underline outline-none hover:bg-surface-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                  active === id && 'border-primary bg-surface-2 font-medium text-foreground',
                )}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="lg:hidden">
        <NativeSelect aria-label="Settings section" value={active} onChange={(event) => navigate(`#${event.target.value}`)}>
          {sections.map(([id, label]) => (
            <option key={id} value={id}>{label}</option>
          ))}
        </NativeSelect>
      </div>
    </>
  )
}
