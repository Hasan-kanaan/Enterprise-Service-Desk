import type { ComponentProps } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

/** Spec §3 Button: h≈36, px 14, radius 8, Label text. */
const buttonVariants = cva(
  "relative inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-label transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        secondary: 'border border-input bg-surface-2 text-foreground hover:bg-surface-3',
        ghost: 'text-muted-foreground hover:bg-surface-3 hover:text-foreground',
        destructive: 'border border-danger/50 bg-danger-soft text-danger hover:bg-danger-soft/70',
        link: 'h-auto px-0 text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-3.5',
        sm: 'h-8 px-3',
        icon: 'size-9',
        /**
         * A 32px ghost icon button drawn inside a 44px click area (touch
         * target): the box is 44px, the visible hover/focus shape is 32px.
         */
        'icon-touch':
          'size-11 rounded-md before:absolute before:inset-1.5 before:rounded-md before:transition-colors hover:bg-transparent hover:before:bg-surface-3 focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:before:ring-2 focus-visible:before:ring-ring [&_svg]:relative',
      },
    },
    // A link stays inline text whatever the size: size classes come after the
    // variant, so its height and padding are set again here.
    compoundVariants: [{ variant: 'link', className: 'h-auto px-0 whitespace-normal text-left' }],
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  // Native semantics kept: inside a form, a Button without type submits.
  const Comp = asChild ? Slot : 'button'
  return <Comp data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />
}

// eslint-disable-next-line react-refresh/only-export-components
export { Button, buttonVariants }
