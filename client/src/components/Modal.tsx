import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type ModalSize = 'confirm' | 'form' | 'large'

const WIDTHS: Record<ModalSize, number> = { confirm: 440, form: 520, large: 720 }
const FIRST_FIELD =
  'input:not(:disabled, [type=hidden]), select:not(:disabled), textarea:not(:disabled)'

export function Modal({
  title,
  children,
  onClose,
  busy = false,
  presentation = 'modal',
  size = 'form',
  description,
  width,
  closeButton = true,
  dismissible = true,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  busy?: boolean
  presentation?: 'modal' | 'drawer'
  size?: ModalSize
  description?: ReactNode
  width?: number
  closeButton?: boolean
  dismissible?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const label = useId()
  const describedBy = useId()
  const drawer = presentation === 'drawer'
  const canDismiss = dismissible && !busy
  useEffect(() => {
    const dialog = ref.current
    const trigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog?.showModal()
    const content = dialog?.querySelector('.modal-content')
    const first =
      dialog?.querySelector<HTMLElement>('[data-autofocus]') ??
      content?.querySelector<HTMLElement>(FIRST_FIELD) ??
      content?.querySelector<HTMLElement>('button:not(:disabled), a[href]')
    first?.focus()
    return () => {
      dialog?.close()
      document.body.style.overflow = overflow
      if (trigger?.isConnected) trigger.focus()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={cn('modal', drawer && 'form-drawer')}
      style={
        {
          '--modal-width': `${width ?? (drawer ? 440 : WIDTHS[size])}px`,
          '--modal-height': size === 'large' ? '640px' : '100svh',
        } as CSSProperties
      }
      role="dialog"
      aria-labelledby={label}
      aria-describedby={description ? describedBy : undefined}
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        if (
          canDismiss &&
          event.target === event.currentTarget &&
          (event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom)
        )
          onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !canDismiss) event.preventDefault()
        if (event.key !== 'Tab') return
        const controls = [
          ...event.currentTarget.querySelectorAll<HTMLElement>(
            'a[href],button,input,select,textarea,[tabindex="0"]',
          ),
        ].filter((el) => !el.matches(':disabled') && el.getClientRects().length)
        const first = controls[0],
          last = controls.at(-1)
        if (!first) {
          event.preventDefault()
          return
        }
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }}
      onCancel={(event) => {
        event.preventDefault()
        if (canDismiss) onClose()
      }}
    >
      <div className={cn('modal-header', !closeButton && 'is-question')}>
        <div className="grid min-w-0 gap-0.5">
          <h2 id={label} className="m-0 text-h2 [overflow-wrap:anywhere]">{title}</h2>
          {description && (
            <p id={describedBy} className="m-0 text-small text-muted-foreground [overflow-wrap:anywhere]">
              {description}
            </p>
          )}
        </div>
        {closeButton && (
          <Button variant="ghost" size="icon-touch" className="-mt-2.5 -mr-3.5 -mb-2.5" disabled={busy} onClick={onClose} aria-label="Close dialog">
            <X />
          </Button>
        )}
      </div>
      <div className="modal-content">{children}</div>
    </dialog>
  )
}
