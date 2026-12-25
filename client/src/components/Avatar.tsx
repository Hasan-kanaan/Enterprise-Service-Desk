import { UserRound } from 'lucide-react'
import { cn } from '@/lib/utils'

/** A person's initial in a round tile (primary-soft). `avatar` stays as the tests' hook. */
export function Avatar({ displayName, size = 32, className }: { displayName?: string | null; size?: number; className?: string }) {
  const name = displayName?.trim() ?? ''
  const initial = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    .segment(name)[Symbol.iterator]().next().value?.segment
  return (
    <span
      className={cn('avatar inline-flex shrink-0 items-center justify-center rounded-full bg-primary-soft font-semibold text-primary', className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}
      aria-hidden="true"
    >
      {initial ? initial.toLocaleUpperCase() : <UserRound size={Math.round(size * 0.55)} />}
    </span>
  )
}
