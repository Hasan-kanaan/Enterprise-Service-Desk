import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/** Spec §3 Input: h 38, radius 8, surface-2 bg, border-strong border, px 12. */
const inputClasses =
  'h-[38px] w-full min-w-0 rounded-md border border-input bg-surface-2 px-3 text-body text-foreground transition-colors outline-none placeholder:text-placeholder focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger aria-invalid:ring-danger/20 file:border-0 file:bg-transparent file:text-label file:text-foreground'

function Input({ className, type, ...props }: ComponentProps<'input'>) {
  return <input type={type} data-slot="input" className={cn(inputClasses, className)} {...props} />
}

export { Input, inputClasses }
