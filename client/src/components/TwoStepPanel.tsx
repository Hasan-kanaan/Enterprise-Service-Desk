import { useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import { disableMfa, getMfaStatus, newRecoveryCodes, validCode } from '@/services/mfa.service'
import { CodeField, RecoveryCodes, TwoStepSetup } from './TwoStepSetup'
import { formatDate } from '@/types/ticketPresentation'
import { Modal } from './Modal'
import { Notice } from './patterns/Notice'
import { SettingRow } from './settings/SettingsUI'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

const FEW_CODES = 2
const loadStatus = () => getMfaStatus()

type Mode = 'idle' | 'setup' | 'replace' | 'codes' | 'disable'

export function TwoStepPanel() {
  const status = useResource(loadStatus)
  const [mode, setMode] = useState<Mode>('idle')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const reset = () => {
    setMode('idle')
    setCode('')
    setError('')
  }
  const act = async (work: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Something went wrong. Try again.'))
    } finally {
      setBusy(false)
    }
  }
  const data = status.data
  const finish = (message: string, recoveryCodes?: string[]) => {
    toast.success(message)
    reset()
    if (recoveryCodes) setCodes(recoveryCodes)
    status.reload()
  }
  const locked = !!data?.lockedUntil
  const change = (label: string, next: Mode) => (
    <Button variant="secondary" size="sm" type="button" onClick={() => setMode(next)}>{label}</Button>
  )
  return (
    <section aria-labelledby="two-step-heading" className="min-w-0 overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex items-center gap-2 px-6 pt-5 pb-4 max-sm:px-4">
        <h2 id="two-step-heading" className="m-0 text-h2">Two-step sign-in</h2>
        {data && <Badge tone={data.enabled ? 'success' : 'neutral'}>{data.enabled ? 'On' : 'Off'}</Badge>}
      </div>
      {!data ? (
        <p className="m-0 px-6 pb-6 text-small text-muted-foreground max-sm:px-4">
          {status.error ? 'Could not load two-step sign-in.' : 'Loading…'}
        </p>
      ) : data.enabled ? (
        <>
          {(locked || data.recoveryCodesLeft <= FEW_CODES) && (
            <div className="grid gap-2 px-6 pb-4 max-sm:px-4">
              {locked && (
                <Notice tone="warning" role="status">Too many wrong codes: codes are refused until {formatDate(data.lockedUntil!, true)}.</Notice>
              )}
              {data.recoveryCodesLeft <= FEW_CODES && (
                <Notice tone="warning">
                  {data.recoveryCodesLeft === 0 ? 'You have no recovery codes left.' : `Only ${data.recoveryCodesLeft} recovery ${data.recoveryCodesLeft === 1 ? 'code is' : 'codes are'} left.`} Create new ones so you can still sign in without your app.
                </Notice>
              )}
            </div>
          )}
          <div className="border-t border-border">
            <SettingRow title="Authenticator app" description={`On since ${formatDate(data.confirmedAt!)}`}>{change('Replace', 'replace')}</SettingRow>
            <SettingRow title="Recovery codes" description={`${data.recoveryCodesLeft} of 10 left`}>{change('Create new codes', 'codes')}</SettingRow>
            {data.required ? (
              <SettingRow title="Turn off" description="Required for your account, so it can’t be turned off.">{null}</SettingRow>
            ) : (
              <SettingRow title="Turn off" description="Signing in will need only your password.">{change('Turn off', 'disable')}</SettingRow>
            )}
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 pb-6 max-sm:px-4">
          <p className="m-0 min-w-0 flex-1 basis-60 text-small text-muted-foreground">
            Add a code from an authenticator app to your password for a safer sign-in.
          </p>
          <Button onClick={() => setMode('setup')}>Set up</Button>
        </div>
      )}
      {(mode === 'setup' || mode === 'replace') && (
        <Modal title={mode === 'replace' ? 'Replace authenticator' : 'Set up two-step sign-in'} onClose={reset}>
          <TwoStepSetup
            replacing={mode === 'replace'}
            onCancel={reset}
            onFinished={(recoveryCodes) => finish(mode === 'replace' ? 'Authenticator replaced' : 'Two-step sign-in is on', recoveryCodes)}
          />
        </Modal>
      )}
      {(mode === 'codes' || mode === 'disable') && (
        <Modal
          title={mode === 'codes' ? 'Create new recovery codes' : 'Turn off two-step sign-in?'}
          description={mode === 'codes' ? 'New codes replace all your current recovery codes.' : 'Signing in will need only your password.'}
          onClose={reset}
          busy={busy}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void act(async () => {
                if (mode === 'codes') {
                  const { recoveryCodes } = await newRecoveryCodes(code)
                  finish('New recovery codes created', recoveryCodes)
                } else {
                  await disableMfa(code)
                  finish('Two-step sign-in is off')
                }
              })
            }}
          >
            <CodeField value={code} onChange={setCode} recovery={mode === 'disable'} label={mode === 'disable' ? 'Code from your app, or a recovery code' : undefined} autoFocus />
            {error && <Notice tone="danger" role="alert">{error}</Notice>}
            <div className="form-footer">
              <Button variant="secondary" type="button" disabled={busy} onClick={reset}>Cancel</Button>
              <Button type="submit" variant={mode === 'disable' ? 'destructive' : 'default'} disabled={busy || (mode === 'codes' ? !validCode(code) : code.replace(/[\s-]/g, '').length < 6)}>
                {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
                {mode === 'codes' ? 'Create new codes' : 'Turn off'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {codes && (
        <Modal title="Save your recovery codes" description="Use one to sign in if you lose your authenticator app. Each works once." onClose={() => undefined} closeButton={false} dismissible={false}>
          <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
        </Modal>
      )}
    </section>
  )
}
