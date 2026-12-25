import type { ComponentProps } from 'react'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** Spec search box: the input with a leading 16px search icon (subtle). Give it an aria-label. */
export function SearchInput({ className, wrapperClassName, ...props }: ComponentProps<'input'> & { wrapperClassName?: string }) {
  return (
    <div data-slot="search-input" className={cn('relative w-full', wrapperClassName)}>
      <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-placeholder" />
      <Input type="search" className={cn('pl-9', className)} {...props} />
    </div>
  )
}
