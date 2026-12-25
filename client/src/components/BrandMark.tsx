import { ShieldCheck } from 'lucide-react'

/** Spec brand: 30px logo tile (primary-soft, shield) + "Kino Service Desk" / "Internal operations". */
export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <div className="flex size-[30px] shrink-0 items-center justify-center rounded-md bg-primary-soft text-primary">
        <ShieldCheck className="size-4" aria-hidden="true" />
      </div>
      {!compact && (
        <div className="grid min-w-0">
          <p className="m-0 truncate text-label font-semibold text-foreground">Kino Service Desk</p>
          <p className="m-0 truncate text-caption text-muted-foreground">Internal operations</p>
        </div>
      )}
    </div>
  )
}
