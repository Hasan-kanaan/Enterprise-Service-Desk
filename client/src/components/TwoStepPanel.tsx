import { useState } from 'react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import { disableMfa, getMfaStatus, newRecoveryCodes, validCode } from '@/services/mfa.service'
import { CodeField, RecoveryCodes, TwoStepSetup } from './TwoStepSetup'
import { formatDate } from '@/types/ticketPresentation'

const loadStatus = () => getMfaStatus()

type Mode = 'idle' | 'setup' | 'replace' | 'codes' | 'disable'

/** Profile section: status, set up, replace, new recovery codes, turn off. */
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
  return (
    <section className="panel detail-body" aria-labelledby="two-step-heading">
      <h2 id="two-step-heading">Two-step sign-in</h2>
      {!data ? (
        status.error ? <p className="muted">Could not load two-step sign-in.</p> : <p className="quiet-note">Loading…</p>
      ) : codes ? (
        <RecoveryCodes codes={codes} onDone={() => { setCodes(null); reset(); status.reload() }} />
      ) : mode === 'setup' || mode === 'replace' ? (
        <TwoStepSetup
          replacing={mode === 'replace'}
          onCancel={reset}
          onFinished={(recoveryCodes) => {
            toast.success(mode === 'replace' ? 'Authenticator replaced' : 'Two-step sign-in is on')
            if (recoveryCodes) setCodes(recoveryCodes)
            else { reset(); status.reload() }
          }}
        />
      ) : mode === 'codes' || mode === 'disable' ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void act(async () => {
              if (mode === 'codes') setCodes((await newRecoveryCodes(code)).recoveryCodes)
              else {
                await disableMfa(code)
                toast.success('Two-step sign-in is off')
                reset()
                status.reload()
              }
            })
          }}
        >
          <p>{mode === 'codes' ? 'New codes replace all your current recovery codes.' : 'Signing in will need only your password.'}</p>
          <CodeField value={code} onChange={setCode} recovery={mode === 'disable'} label={mode === 'disable' ? 'Code from your app, or a recovery code' : undefined} autoFocus />
          {error && <p className="error-state" role="alert">{error}</p>}
          <div className="button-row">
            <button type="button" className="button secondary" onClick={reset}>Cancel</button>
            <button type="submit" className={mode === 'disable' ? 'button danger' : 'button'} disabled={busy || (mode === 'codes' ? !validCode(code) : code.replace(/[\s-]/g, '').length < 6)}>
              {mode === 'codes' ? 'Create new codes' : 'Turn off'}
            </button>
          </div>
        </form>
      ) : data.enabled ? (
        <>
          <p>
            <strong>On</strong> since {formatDate(data.confirmedAt!)}. {data.recoveryCodesLeft} of 10 recovery codes left.
            {data.required && ' Required for your account.'}
          </p>
          {data.lockedUntil && <p className="notice warning" role="status">Too many wrong codes: codes are refused until {formatDate(data.lockedUntil)}.</p>}
          <div className="button-row">
            <button className="button secondary" onClick={() => setMode('replace')}>Replace authenticator</button>
            <button className="button secondary" onClick={() => setMode('codes')}>New recovery codes</button>
            {!data.required && <button className="button secondary" onClick={() => setMode('disable')}>Turn off</button>}
          </div>
        </>
      ) : (
        <>
          <p>Off. Add a code from an authenticator app to your password for a safer sign-in.</p>
          <button className="button" onClick={() => setMode('setup')}>Set up two-step sign-in</button>
        </>
      )}
    </section>
  )
}
