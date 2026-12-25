import { createContext, useContext, useState, type ComponentProps } from 'react'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import { cn } from '@/lib/utils'

type PopoverContainer = { container: HTMLElement | null; setContainer: (container: HTMLElement | null) => void }

const PopoverContainerContext = createContext<PopoverContainer>({ container: null, setContainer: () => {} })

function Popover(props: ComponentProps<typeof PopoverPrimitive.Root>) {
  const [container, setContainer] = useState<HTMLElement | null>(null)
  return (
    <PopoverContainerContext.Provider value={{ container, setContainer }}>
      <PopoverPrimitive.Root {...props} />
    </PopoverContainerContext.Provider>
  )
}

function PopoverTrigger({ onClick, ...props }: ComponentProps<typeof PopoverPrimitive.Trigger>) {
  const { setContainer } = useContext(PopoverContainerContext)
  return (
    <PopoverPrimitive.Trigger
      onClick={(event) => {
        setContainer(event.currentTarget.closest('dialog'))
        onClick?.(event)
      }}
      {...props}
    />
  )
}

const PopoverAnchor = PopoverPrimitive.Anchor

function PopoverContent({
  className,
  align = 'start',
  sideOffset = 4,
  onCloseAutoFocus,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Content>) {
  const { container } = useContext(PopoverContainerContext)
  return (
    <PopoverPrimitive.Portal container={container}>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'z-50 rounded-lg border border-input bg-popover text-popover-foreground shadow-lg outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
          className,
        )}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          const moved = document.activeElement && document.activeElement !== document.body
          if (moved) event.preventDefault()
        }}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}

export { Popover, PopoverTrigger, PopoverAnchor, PopoverContent }
