import type { ReactNode } from 'react'
import { AlertCircle, LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal, type ModalSize } from './Modal'
import { adminSubmitErrorMessage, useAdminSubmit } from './patterns/admin-submit'

export function AdminDialog({
  title,
  children,
  valid = true,
  submit,
  onClose,
  onDone,
  onReload,
  presentation = 'modal',
  size = 'form',
  submitLabel,
  busyLabel = 'Saving…',
  destructive = false,
  description,
  width,
  shownInForm,
  missing,
  note,
  noSubmit = false,
}: {
  title: string
  children?: ReactNode
  valid?: boolean
  submit: () => Promise<unknown>
  onClose: () => void
  onDone: () => void
  onReload?: () => void
  presentation?: 'modal' | 'drawer'
  size?: ModalSize
  submitLabel: string
  busyLabel?: string
  destructive?: boolean
  description?: ReactNode
  width?: number
  shownInForm?: (error: unknown) => boolean
  missing?: string
  note?: ReactNode
  noSubmit?: boolean
}) {
  const { busy, error, stale, onSubmit, onInput } = useAdminSubmit({ submit, onDone, valid, onReload })
  const question = size === 'confirm' && presentation === 'modal'
  return (
    <Modal
      title={title}
      onClose={onClose}
      busy={busy}
      presentation={presentation}
      size={size}
      description={description}
      width={width}
      closeButton={!question}
    >
      <form onSubmit={onSubmit} onInput={onInput}>
        <fieldset disabled={busy || stale}>{children}</fieldset>
        {!!error && !shownInForm?.(error) && (
          <div className="error-state" role="alert">
            <AlertCircle className="mt-px size-4 shrink-0" aria-hidden="true" />
            <div className="grid justify-items-start gap-1">
              <p className="m-0">{adminSubmitErrorMessage(error)}</p>
              {stale && (
                <Button variant="link" type="button" onClick={onReload}>
                  Reload administration
                </Button>
              )}
            </div>
          </div>
        )}
        <div className="form-footer">
          {!busy && ((!valid && missing) || note) && (
            <p className="form-reason" role="status">{!valid && missing ? missing : note}</p>
          )}
          <Button variant="secondary" type="button" disabled={busy} onClick={onClose} data-autofocus={question || undefined}>
            {noSubmit ? 'Close' : 'Cancel'}
          </Button>
          {!noSubmit && (
            <Button variant={destructive ? 'destructive' : 'default'} disabled={busy || stale || !valid} type="submit">
              {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
              {busy ? busyLabel : submitLabel}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  )
}
