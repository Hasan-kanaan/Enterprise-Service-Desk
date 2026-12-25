import type { ReactNode } from 'react'
import { Card } from '@/components/ui/card'

export function StatCard({ label, value, note, children }: { label: ReactNode; value: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <Card data-slot="stat-card" className="min-w-0 content-start gap-1 px-4.5 py-3.5">
      <span className="text-small text-muted-foreground">{label}</span>
      <strong className="text-h1 font-semibold tabular-nums">{value}</strong>
      {note && <span className="text-caption text-muted-foreground [overflow-wrap:anywhere]">{note}</span>}
      {children}
    </Card>
  )
}
