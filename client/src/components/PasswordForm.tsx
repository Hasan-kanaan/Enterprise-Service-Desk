import { useState } from 'react'
import { toast } from 'sonner'
import { changePassword } from '@/services/auth.service'
import { getApiErrorMessage } from '@/services/api'
import { LoaderCircle } from 'lucide-react'
import { Notice } from './patterns/Notice'
import { PasswordInput } from './patterns/PasswordInput'
import { newPasswordProblem, PASSWORDS_DIFFER } from '@/lib/new-password'
import { SettingsFooter } from './settings/SettingsUI'
import { Button } from '@/components/ui/button'

export function PasswordForm() {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <form
      className="security-form min-w-0 overflow-hidden rounded-lg border border-border bg-card"
      aria-labelledby="change-password-heading"
      onSubmit={async (event) => {
        event.preventDefault()
        if (busy) return
        const problem = newPasswordProblem(password) || (password === confirm ? '' : PASSWORDS_DIFFER)
        if (problem) {
          toast.warning('Check the password requirements and confirmation.')
          setError(problem)
          return
        }
        setBusy(true)
        setError('')
        try {
          await changePassword(current, password)
          setCurrent('')
          setPassword('')
          setConfirm('')
          toast.success(
            'Password updated. A fresh sign-in is required on all devices.',
          )
        } catch (failure) {
          toast.error(getApiErrorMessage(failure, 'Password could not be updated.'))
          setError(
            getApiErrorMessage(failure, 'Password could not be updated.'),
          )
        } finally {
          setBusy(false)
        }
      }}
    >
      <h2 id="change-password-heading" className="m-0 px-6 pt-5 text-h2 max-sm:px-4">Change password</h2>
      <fieldset disabled={busy} className="m-0 grid min-w-0 max-w-[408px] gap-5 border-0 px-6 pt-4 pb-6 max-sm:max-w-none max-sm:px-4">
        <label className="grid gap-1.5 text-label">
          Current password
          <PasswordInput label="current password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
        </label>
        <div className="grid gap-1.5">
          <label className="grid gap-1.5 text-label">
            New password
            <PasswordInput
              label="new password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby="new-password-rule"
            />
          </label>
          <p id="new-password-rule" className="m-0 text-caption text-muted-foreground">
            At least 8 characters. Not a common password, your name or your email address.
          </p>
        </div>
        <label className="grid gap-1.5 text-label">
          Confirm new password
          <PasswordInput label="confirmed password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        {error && <Notice tone="danger" role="alert">{error}</Notice>}
      </fieldset>
      <SettingsFooter note="This signs you out on all devices.">
        <Button disabled={busy} type="submit">
          {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
          {busy ? 'Saving…' : 'Change password'}
        </Button>
      </SettingsFooter>
    </form>
  )
}
