import { useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import { requiresAdministrationReload } from '../admin-conflict'

/**
 * The administration save flow shared by AdminDialog and FormDrawer: one submit
 * at a time, a toast on failure, and a "stale" state when the record changed
 * underneath (then only "Reload administration" helps).
 */
export function useAdminSubmit({
  submit,
  onDone,
  valid = true,
  onReload,
}: {
  submit: () => Promise<unknown>
  onDone: () => void
  valid?: boolean
  onReload?: () => void
}) {
  const submitting = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const stale = !!onReload && requiresAdministrationReload(getApiStatus(error), getApiErrorMessage(error, ''))
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting.current || busy || !valid || stale) return
    submitting.current = true
    setBusy(true)
    setError(undefined)
    try {
      await submit()
      onDone()
    } catch (failure) {
      setError(failure)
      toast.error(getApiErrorMessage(failure, 'Could not save the change. Please try again.'))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  /** An error about the old input goes once the input changes (not a stale record). */
  const onInput = () => {
    if (error !== undefined && !stale) setError(undefined)
  }
  return { busy, error, stale, onSubmit, onInput }
}

/** The sentence shown under the form when saving failed. */
export function adminSubmitErrorMessage(error: unknown) {
  return getApiStatus(error) === 403
    ? 'You no longer have permission for this operation.'
    : getApiStatus(error) === 404
      ? 'This account or organization record is no longer available.'
      : getApiErrorMessage(error, 'Could not save the change. Check the details and try again.')
}
