import { encode } from 'uqr'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { getApiErrorMessage } from '@/services/api'
import { confirmMfaSetup, startMfaSetup, validCode, type MfaSetup } from '@/services/mfa.service'

/** The QR code as plain SVG shapes: nothing is injected as HTML. */
export function QrCode({ value, label }: { value: string; label: string }) {
  const { data, size } = useMemo(() => encode(value, { border: 2 }), [value])
  const path = useMemo(
    () =>
      data
        .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
        .join(''),
    [data],
  )
  return (
    <svg className="mfa-qr" role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

/** Six digits from the app (or, where allowed, a recovery code). */
export function CodeField({
  value,
  onChange,
  label = 'Code from your authenticator app',
  recovery = false,
  autoFocus = false,
}: {
  value: string
  onChange: (value: string) => void
  label?: string
  recovery?: boolean
  autoFocus?: boolean
}) {
  return (
    <label className="field">
      {label}
      <input
        aria-label={label}
        value={value}
        onChange={(event) => onChange(recovery ? event.target.value.toUpperCase() : event.target.value.replace(/\D/g, '').slice(0, 6))}
        inputMode={recovery ? 'text' : 'numeric'}
        autoComplete="one-time-code"
        autoCapitalize={recovery ? 'characters' : 'off'}
        spellCheck={false}
        maxLength={recovery ? 20 : 6}
        placeholder={recovery ? 'ABCDE-FGHJK' : '123456'}
        autoFocus={autoFocus}
      />
    </label>
  )
}

export function RecoveryCodes({ codes, onDone, doneLabel = 'I saved these codes' }: { codes: string[]; onDone: () => void; doneLabel?: string }) {
  const text = codes.join('\n')
  return (
    <div className="mfa-recovery">
      <p>
        <strong>Save these recovery codes now.</strong> Each one signs you in once if you lose your phone. They won't be shown again.
      </p>
      <ol className="mfa-recovery-codes" aria-label="Recovery codes">
        {codes.map((code) => (
          <li key={code}><code>{code}</code></li>
        ))}
      </ol>
      <div className="button-row">
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(
              () => toast.success('Recovery codes copied'),
              () => toast.error('Could not copy. Select and copy the codes instead.'),
            )
          }}
        >
          Copy
        </button>
        <a
          className="button secondary"
          download="service-desk-recovery-codes.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(`Kino Service Desk recovery codes\n\n${text}\n`)}`}
        >
          Download
        </a>
        <button type="button" className="button" onClick={onDone}>
          {doneLabel}
        </button>
      </div>
    </div>
  )
}

/**
 * Setting up an authenticator, or replacing one: replacing first asks for a
 * code from the current app, which keeps working until the new one is
 * confirmed.
 */
export function TwoStepSetup({ replacing = false, onFinished, onCancel }: { replacing?: boolean; onFinished: (recoveryCodes?: string[]) => void; onCancel?: () => void }) {
  const [setup, setSetup] = useState<MfaSetup | null>(null)
  const [currentCode, setCurrentCode] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (work: () => Promise<void>) => {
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
  if (!setup)
    return (
      <form
        className="mfa-setup"
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => setSetup(await startMfaSetup(replacing ? currentCode : undefined)))
        }}
      >
        {replacing ? (
          <>
            <p>Enter a code from your current authenticator app. It keeps working until the new one is confirmed.</p>
            <CodeField value={currentCode} onChange={setCurrentCode} label="Code from your current app" autoFocus />
          </>
        ) : (
          <p>You need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.</p>
        )}
        {error && <p className="error-state" role="alert">{error}</p>}
        <div className="button-row">
          {onCancel && <button type="button" className="button secondary" onClick={onCancel}>Cancel</button>}
          <button className="button" type="submit" disabled={busy || (replacing && !validCode(currentCode))}>
            {busy ? 'Starting…' : replacing ? 'Continue' : 'Set up authenticator'}
          </button>
        </div>
      </form>
    )
  return (
    <form
      className="mfa-setup"
      onSubmit={(event) => {
        event.preventDefault()
        void run(async () => {
          const result = await confirmMfaSetup(code)
          onFinished(result.recoveryCodes)
        })
      }}
    >
      <ol className="mfa-steps">
        <li>Scan this QR code with your authenticator app.</li>
      </ol>
      <QrCode value={setup.uri} label="QR code for your authenticator app" />
      <details>
        <summary>Can't scan it? Enter this key instead</summary>
        <p><code className="mfa-secret">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code></p>
        <p className="quiet-note">Time-based, 6 digits, every 30 seconds.</p>
      </details>
      <ol className="mfa-steps" start={2}>
        <li>Enter the 6-digit code the app shows.</li>
      </ol>
      <CodeField value={code} onChange={setCode} autoFocus />
      {error && <p className="error-state" role="alert">{error}</p>}
      <div className="button-row">
        {onCancel && <button type="button" className="button secondary" onClick={onCancel}>Cancel</button>}
        <button className="button" type="submit" disabled={busy || !validCode(code)}>
          {busy ? 'Checking…' : 'Confirm'}
        </button>
      </div>
    </form>
  )
}
