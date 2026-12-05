import type { ReactNode } from 'react'

export function RefreshSurface({
  busy,
  children,
}: {
  busy: boolean
  children: ReactNode
}) {
  return (
    <div className="refresh-surface" aria-busy={busy}>
      {busy && (
        <p className="refresh-status" role="status">
          Refreshing…
        </p>
      )}
      <div inert={busy}>{children}</div>
    </div>
  )
}
