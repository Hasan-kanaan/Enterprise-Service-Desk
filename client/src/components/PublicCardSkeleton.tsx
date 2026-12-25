import { Skeleton } from '@/components/Skeleton'
import { cn } from '@/lib/utils'

export function PublicCardSkeleton({ label, split = false }: { label: string; split?: boolean }) {
  return (
    <div role="status" aria-busy="true" className={cn('flex w-full flex-1 items-center justify-center', split && 'min-h-svh px-5 lg:pl-[50%]')}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="grid w-full max-w-[400px] gap-6 rounded-2xl border border-border bg-card p-8 max-sm:p-5">
        <Skeleton shape="heading" />
        <Skeleton shape="control" />
        <Skeleton shape="control" />
        <Skeleton shape="control" />
      </div>
    </div>
  )
}
