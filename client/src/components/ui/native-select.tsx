import type { ComponentProps } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { inputClasses } from './input'

/**
 * Spec §3 Input, Select variant: the browser's own <select> (keyboard, screen
 * readers, phones and form values unchanged) styled as the input, with a chevron.
 * shadcn's "native-select" pattern; no Radix.
 */
function NativeSelect({ className, wrapperClassName, ...props }: ComponentProps<'select'> & { wrapperClassName?: string }) {
  return (
    <div data-slot="native-select-wrapper" className={cn('relative w-full', wrapperClassName)}>
      <select
        data-slot="native-select"
        // min-h-0 and bg-none undo the older global select rule (40px, its own chevron).
        className={cn(inputClasses, 'min-h-0 cursor-pointer appearance-none bg-none pr-9', className)}
        {...props}
      />
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-placeholder"
      />
    </div>
  )
}

function NativeSelectOption(props: ComponentProps<'option'>) {
  return <option data-slot="native-select-option" {...props} />
}

export { NativeSelect, NativeSelectOption }
