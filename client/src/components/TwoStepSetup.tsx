import { encode } from 'uqr'
import { useMemo, useState, type ReactNode } from 'react'
import { Copy, Download } from 'lucide-react'
import { toast } from 'sonner'
import { getApiErrorMessage } from '@/services/api'
import {
  confirmMfaSetup,
  resendSetupEmailCode,
  startMfaSetup,
  validCode,
  type EmailCodeStatus,
  type MfaSetup,
} from '@/services/mfa.service'
import { Notice } from '@/components/patterns/Notice'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useMediaQuery } from '@/hooks/useMediaQuery'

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
    <svg className="mfa-qr size-44 rounded-lg bg-white" role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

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
    <label className="grid max-w-60 gap-1.5 text-label max-sm:max-w-none">
      {label}
      <Input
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

const validSetupCode = (code: string) => {
  const normalized = code.replace(/[\s-]+/g, '')
  return /^\d{6}$/.test(normalized) || /^[A-Z0-9]{16}$/.test(normalized)
}

const emailCodeNotes: Record<EmailCodeStatus, string> = {
  sent: 'Sent to your account email. It expires in 10 minutes.',
  'already-sent': 'We emailed you a code less than a minute ago. Use that one.',
  failed:
    'We couldn’t send the email. Ask your administrator to check email settings. If you have a one-time code from a server recovery, enter it here.',
}

export function RecoveryCodes({ codes, onDone, doneLabel = 'I saved these codes' }: { codes: string[]; onDone: () => void; doneLabel?: string }) {
  const text = codes.join('\n')
  return (
    <div className="mfa-recovery grid gap-4">
      <Notice tone="warning">They won’t be shown again.</Notice>
      <ol className="mfa-recovery-codes m-0 grid list-none grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg border border-border bg-surface-2 p-4 text-center" aria-label="Recovery codes">
        {codes.map((code) => <li key={code}><code className="text-small">{code}</code></li>)}
      </ol>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => copyText(text, 'Recovery codes copied')}>
          <Copy aria-hidden="true" />
          Copy
        </Button>
        <Button asChild variant="secondary">
          <a
            download="service-desk-recovery-codes.txt"
            href={`data:text/plain;charset=utf-8,${encodeURIComponent(`Kino Service Desk recovery codes\n\n${text}\n`)}`}
          >
            <Download aria-hidden="true" />
            Download
          </a>
        </Button>
      </div>
      <Button type="button" onClick={onDone}>{doneLabel}</Button>
    </div>
  )
}

function copyText(text: string, done: string) {
  const failed = () => toast.error('Could not copy. Select the text and copy it instead.')
  if (navigator.clipboard) void navigator.clipboard.writeText(text).then(() => toast.success(done), failed)
  else failed()
}

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[24px_minmax(0,1fr)] gap-x-3 gap-y-3">
      <span aria-hidden="true" className="flex size-6 items-center justify-center rounded-full bg-surface-3 text-caption font-semibold">{number}</span>
      <strong className="self-center text-body font-medium">{title}</strong>
      <div className="col-start-2 grid min-w-0 gap-3">{children}</div>
    </li>
  )
}

function SetupKey({ setup }: { setup: MfaSetup }) {
  const phone = useMediaQuery('(max-width: 639px)')
  const [shown, setShown] = useState<'qr' | 'key' | null>(null)
  const showQr = shown === 'qr' || (!shown && !phone)
  if (showQr)
    return (
      <div className="flex flex-wrap items-center gap-4">
        <QrCode value={setup.uri} label="QR code for your authenticator app" />
        <p className="m-0 grid justify-items-start gap-1 text-small text-muted-foreground">
          Can’t scan it?
          <Button type="button" variant="link" onClick={() => setShown('key')}>Enter a key instead</Button>
        </p>
      </div>
    )
  return (
    <div className="grid gap-2">
      {shown === 'key' && (
        <code className="mfa-secret rounded-md border border-border bg-surface-2 px-3 py-2.5 text-body tracking-wide [overflow-wrap:anywhere]">
          {setup.secret.replace(/(.{4})/g, '$1 ').trim()}
        </code>
      )}
      <Button type="button" variant="secondary" className="w-full" onClick={() => {
        setShown('key')
        copyText(setup.secret, 'Key copied')
      }}>
        <Copy aria-hidden="true" />
        Copy the key
      </Button>
      <p className="m-0 text-caption text-muted-foreground">Time-based, 6 digits, every 30 seconds.</p>
      <Button type="button" variant="link" className="w-fit" onClick={() => setShown('qr')}>Show the QR code</Button>
    </div>
  )
}

export function TwoStepSetup({
  replacing = false,
  onFinished,
  onCancel,
}: {
  replacing?: boolean
  onFinished: (recoveryCodes?: string[]) => void
  onCancel?: () => void
}) {
  const [setup, setSetup] = useState<MfaSetup | null>(null)
  const [currentCode, setCurrentCode] = useState('')
  const [code, setCode] = useState('')
  const [setupCode, setSetupCode] = useState('')
  const [emailCode, setEmailCode] = useState<EmailCodeStatus | undefined>()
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
  const buttons = (label: string, disabled: boolean) => (
    <div className={onCancel ? 'form-footer' : 'flex gap-2'}>
      {onCancel && <Button variant="secondary" type="button" disabled={busy} onClick={onCancel}>Cancel</Button>}
      <Button type="submit" className={onCancel ? undefined : 'flex-1'} disabled={busy || disabled}>{label}</Button>
    </div>
  )
  const problem = error && <Notice tone="danger" role="alert">{error}</Notice>
  if (!setup)
    return (
      <form
        className={cn('mfa-setup', !onCancel && 'grid gap-5')}
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            const started = await startMfaSetup(replacing ? currentCode : undefined)
            setSetup(started)
            setEmailCode(started.emailCode)
          })
        }}
      >
        {replacing ? (
          <>
            <p className="m-0 text-small text-muted-foreground">Your current app keeps working until the new one is confirmed.</p>
            <CodeField value={currentCode} onChange={setCurrentCode} label="Code from your current app" autoFocus />
          </>
        ) : (
          <p className="m-0 text-body text-muted-foreground">
            You need an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password.
          </p>
        )}
        {problem}
        {buttons(busy ? 'Starting…' : 'Continue', replacing && !validCode(currentCode))}
      </form>
    )
  return (
    <form
      className={cn('mfa-setup', !onCancel && 'grid gap-6')}
      onSubmit={(event) => {
        event.preventDefault()
        void run(async () => {
          const result = await confirmMfaSetup(code, emailCode ? setupCode : undefined)
          onFinished(result.recoveryCodes)
        })
      }}
    >
      <ol className="grid list-none gap-6 p-0">
        <Step number={1} title="Add your account to the app"><SetupKey setup={setup} /></Step>
        <Step number={2} title="Enter the 6-digit code from the app">
          <CodeField value={code} onChange={setCode} label="Code from the app" autoFocus />
        </Step>
        {emailCode && (
          <Step number={3} title="Enter the code we emailed you">
            {emailCode === 'failed' ? (
              <Notice tone="danger" role="alert">{emailCodeNotes.failed}</Notice>
            ) : (
              <p className="m-0 text-small text-muted-foreground" role="status">{emailCodeNotes[emailCode]}</p>
            )}
            <Button
              variant="link"
              type="button"
              className="w-fit"
              disabled={busy}
              onClick={() => void run(async () => setEmailCode((await resendSetupEmailCode()).emailCode))}
            >
              Send a new code
            </Button>
            <label className="grid max-w-60 gap-1.5 text-label max-sm:max-w-none">
              Code from your email
              <Input
                aria-label="Code from your email"
                value={setupCode}
                onChange={(event) => setSetupCode(event.target.value.toUpperCase().slice(0, 19))}
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={19}
                placeholder="123456"
              />
            </label>
          </Step>
        )}
      </ol>
      {problem}
      {buttons(busy ? 'Checking…' : 'Turn on', !validCode(code) || (!!emailCode && !validSetupCode(setupCode)))}
    </form>
  )
}
