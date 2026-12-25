import { useCallback, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Modal } from './Modal'
import { ConfirmText } from './patterns/ConfirmText'

export type ConfirmOptions = {
  title: string
  body?: ReactNode
  effects?: string[]
  unchanged?: ReactNode
  confirmLabel: string
  cancelLabel?: string
  destructive?: boolean
}

type Pending = ConfirmOptions & { resolve: (confirmed: boolean) => void }

export function useConfirm() {
  const [pending, setPending] = useState<Pending | null>(null)
  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => setPending({ ...options, resolve })),
    [],
  )
  const close = (confirmed: boolean) => {
    pending?.resolve(confirmed)
    setPending(null)
  }
  const dialog = pending ? (
    <Modal title={pending.title} size="confirm" closeButton={false} onClose={() => close(false)}>
      <ConfirmText effects={pending.effects} unchanged={pending.unchanged}>{pending.body}</ConfirmText>
      <div className="form-footer">
        <Button variant="secondary" type="button" data-autofocus onClick={() => close(false)}>
          {pending.cancelLabel ?? 'Cancel'}
        </Button>
        <Button
          variant={pending.destructive ? 'destructive' : 'default'}
          type="button"
          data-confirm
          onClick={() => close(true)}
        >
          {pending.confirmLabel}
        </Button>
      </div>
    </Modal>
  ) : null
  return [confirm, dialog] as const
}
