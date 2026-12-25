import { useRef, useState, type ReactNode } from 'react'
import { AlertCircle, LoaderCircle } from 'lucide-react'
import { Modal, type ModalSize } from './Modal'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import { Button } from '@/components/ui/button'

export function OperationDialog({
  title,
  description,
  children,
  submit,
  onClose,
  onDone,
  onReload,
  onFailure,
  valid = true,
  missing,
  submitLabel,
  busyLabel = 'Saving…',
  cancelLabel = 'Cancel',
  destructive = false,
  size = 'form',
  presentation = 'modal',
  recordName = 'ticket',
  reloadOnConflict = true,
}: {
  title: string
  description?: ReactNode
  children?: ReactNode
  submit: () => Promise<unknown>
  onClose: () => void
  onDone: () => void
  onReload?: () => void
  onFailure?: (failure: unknown) => boolean
  valid?: boolean
  missing?: string
  submitLabel: string
  busyLabel?: string
  cancelLabel?: string
  destructive?: boolean
  size?: ModalSize
  presentation?: 'modal' | 'drawer'
  recordName?: string
  reloadOnConflict?: boolean
}) {
  const submitting = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const stale = reloadOnConflict && getApiStatus(error) === 409
  const question = size === 'confirm' && presentation === 'modal'
  return (
    <Modal
      title={title}
      description={description}
      onClose={onClose}
      busy={busy}
      size={size}
      presentation={presentation}
      closeButton={!question}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          if (submitting.current || busy || !valid || stale) return
          submitting.current = true
          setBusy(true)
          setError(undefined)
          try {
            await submit()
            onDone()
          } catch (failure) {
            if (!onFailure?.(failure)) setError(failure)
          } finally {
            submitting.current = false
            setBusy(false)
          }
        }}
      >
        <fieldset disabled={busy || stale}>{children}</fieldset>
        {!!error && (
          <div className="error-state" role="alert">
            <AlertCircle className="mt-px size-4 shrink-0" aria-hidden="true" />
            <div className="grid justify-items-start gap-1">
              <p className="m-0">
                {getApiErrorMessage(
                  error,
                  stale
                    ? `Someone else changed this ${recordName} while you had it open.`
                    : getApiStatus(error) === 403
                      ? 'You do not have access to do this any more.'
                      : 'We could not confirm this change. Try again.',
                )}
              </p>
              {stale && (
                <Button variant="link" type="button" onClick={onReload}>
                  Reload {recordName}
                </Button>
              )}
            </div>
          </div>
        )}
        <div className="form-footer">
          {!busy && !valid && missing && <p className="form-reason" role="status">{missing}</p>}
          <Button variant="secondary" type="button" disabled={busy} onClick={onClose} data-autofocus={question || undefined}>
            {cancelLabel}
          </Button>
          <Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={busy || !valid || stale}>
            {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            {busy ? busyLabel : submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
