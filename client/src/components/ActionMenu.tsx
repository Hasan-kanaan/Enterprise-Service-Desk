import { useId, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode, useEffect } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const MENU_WIDTH = 232

export function ActionMenu({
  label = 'Actions',
  heading,
  children,
  triggerClassName,
}: {
  label?: string
  heading: ReactNode
  children: ReactNode
  triggerClassName?: string
}) {
  const id = useId()
  const popover = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ top: 0, left: 0 })
  const [open, setOpen] = useState(false)
  const actions = () => [...(popover.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? [])]
  useEffect(() => {
    const menu = popover.current
    if (!menu) return
    const onToggle = () => {
      const isOpen = menu.matches(':popover-open')
      setOpen(isOpen)
      if (isOpen && !menu.contains(document.activeElement))
        menu.querySelector<HTMLElement>('button:not(:disabled), a[href]')?.focus()
    }
    menu.addEventListener('toggle', onToggle)
    return () => menu.removeEventListener('toggle', onToggle)
  }, [])
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = actions()
    const at = list.indexOf(document.activeElement as HTMLElement)
    const next =
      event.key === 'ArrowDown' ? list[(at + 1) % list.length]
      : event.key === 'ArrowUp' ? list[(at - 1 + list.length) % list.length]
      : event.key === 'Home' ? list[0]
      : event.key === 'End' ? list.at(-1)
      : null
    if (!next) return
    event.preventDefault()
    next.focus()
  }
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-touch"
        className={cn('action-menu-trigger', triggerClassName)}
        aria-label={label}
        aria-controls={id}
        aria-expanded={open}
        title={label}
        onClick={(event) => {
          const menu = popover.current
          if (!menu) return
          if (menu.matches(':popover-open')) {
            menu.hidePopover()
            return
          }
          const rect = event.currentTarget.getBoundingClientRect()
          setPosition({
            top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 320)),
            left: Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)),
          })
          menu.showPopover()
        }}
      >
        <MoreHorizontal />
      </Button>
      <div
        id={id}
        ref={popover}
        popover="auto"
        role="group"
        className="action-menu inset-auto top-auto m-0 h-fit max-w-none content-start gap-0.5 overflow-auto border-input bg-popover text-popover-foreground shadow-lg max-sm:inset-x-0 max-sm:bottom-0 max-sm:max-h-[calc(100svh-48px)] max-sm:w-full max-sm:rounded-t-2xl max-sm:border-0 max-sm:border-t max-sm:px-2 max-sm:pt-2 max-sm:pb-[max(8px,env(safe-area-inset-bottom))] max-sm:backdrop:pointer-events-auto max-sm:backdrop:bg-background/70 sm:top-(--menu-top) sm:left-(--menu-left) sm:max-h-[min(320px,calc(100svh-16px))] sm:w-[232px] sm:rounded-lg sm:border sm:p-1 [&:popover-open]:grid"
        style={{ '--menu-top': `${position.top}px`, '--menu-left': `${position.left}px` } as CSSProperties}
        aria-label={label}
        onKeyDown={move}
        onClick={(event) => {
          if (event.target === event.currentTarget && event.clientY < event.currentTarget.getBoundingClientRect().top) {
            event.currentTarget.hidePopover()
            return
          }
          if ((event.target as HTMLElement).closest('button:not(:disabled), a')) {
            popover.current?.hidePopover()
            const trigger = popover.current?.previousElementSibling
            if (trigger instanceof HTMLElement) trigger.focus()
          }
        }}
      >
        <div className="mb-1 border-b border-border px-3 pt-2 pb-3 text-label font-semibold [overflow-wrap:anywhere] sm:hidden">{heading}</div>
        {children}
      </div>
    </>
  )
}

export function ActionMenuItem({
  icon,
  destructive = false,
  reason,
  className,
  children,
  ...props
}: ComponentProps<'button'> & { icon?: ReactNode; destructive?: boolean; reason?: string }) {
  return (
    <button
      type="button"
      data-slot="action-menu-item"
      className={cn(
        "flex min-h-9 w-full max-sm:min-h-11 max-sm:px-3 cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-small text-foreground outline-none hover:bg-surface-3 focus-visible:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg:not([class*='text-'])]:text-muted-foreground",
        destructive && 'font-semibold text-danger hover:bg-danger-soft focus-visible:bg-danger-soft [&_svg:not([class*=text-])]:text-danger',
        className,
      )}
      {...props}
    >
      {icon}
      {reason ? (
        <span className="grid">
          <span>{children}</span>
          <span className="text-caption font-normal">{reason}</span>
        </span>
      ) : (
        children
      )}
    </button>
  )
}

export function ActionMenuSeparator() {
  return <hr aria-hidden="true" className="-mx-1 my-1 h-px border-0 bg-border" />
}
