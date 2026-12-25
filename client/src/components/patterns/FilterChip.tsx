import type { ComponentProps } from 'react'
import { Check, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Spec filter chip: a dashed pill with "+" that toggles one filter (e.g.
 * "No line manager"). On: solid primary border, check icon, aria-pressed.
 */
export function FilterChip({
  pressed,
  onPressedChange,
  className,
  children,
  ...props
}: Omit<ComponentProps<'button'>, 'onClick'> & {
  pressed: boolean
  onPressedChange: (pressed: boolean) => void
}) {
  return (
    <button
      type="button"
      data-slot="filter-chip"
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-input px-3 text-label text-muted-foreground transition-colors outline-none hover:bg-surface-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-pressed:border-solid aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:text-foreground [&_svg]:size-3.5',
        className,
      )}
      {...props}
    >
      {pressed ? <Check aria-hidden="true" className="text-primary" /> : <Plus aria-hidden="true" />}
      {children}
    </button>
  )
}
