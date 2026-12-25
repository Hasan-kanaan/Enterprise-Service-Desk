import type { ComponentProps } from 'react'
import * as SwitchPrimitive from '@radix-ui/react-switch'
import { cn } from '@/lib/utils'

/**
 * Spec §3 Switch: 34×20 track. On = primary track + dark knob; Off = surface-3
 * track + border + muted knob. Replaces checkboxes for on/off settings.
 * Radix renders <button role="switch" aria-checked>; give it a <label htmlFor>
 * or an aria-label.
 */
function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'peer inline-flex h-5 w-[34px] shrink-0 cursor-pointer items-center rounded-full border border-input bg-surface-3 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-3.5 translate-x-[2px] rounded-full bg-muted-foreground transition-transform data-[state=checked]:translate-x-4 data-[state=checked]:bg-switch-knob-on"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
