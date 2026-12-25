import { newPasswordProblem, PASSWORDS_DIFFER } from '@/lib/new-password'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Circle, KeyRound, Mail, ShieldCheck, Unlink } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { FormField } from '@/components/patterns/FormField'
import { Notice } from '@/components/patterns/Notice'
import { PasswordInput } from '@/components/patterns/PasswordInput'
import { PublicAuthCard, ReturnToSignIn } from '@/components/PublicAuthCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import api, { getApiErrorMessage, getApiStatus } from '@/services/api'
import { accountLinkUsable, completeAccountAction } from '@/services/auth.service'

const copy = {
  activate: {
    title: 'Activate your account',
    description: 'Choose a password to get started.',
    submit: 'Save password',
    busy: 'Saving…',
    done: 'You’re all set',
    message: 'Your password is saved. You can sign in now.',
  },
  'reset-password': {
    title: 'Reset your password',
    description: 'Choose a new password.',
    submit: 'Save password',
    busy: 'Saving…',
    done: 'Password changed',
    message: 'Sign in with your new password.',
  },
  'forgot-password': {
    title: 'Forgot your password?',
    description: 'We’ll email you a link to choose a new one.',
    submit: 'Send reset link',
    busy: 'Sending…',
    done: 'Check your inbox',
    message: 'If this email has an account here, a reset link is on its way.',
  },
  'resend-activation': {
    title: 'Get a new activation email',
    description: 'For an account you have not activated yet.',
    submit: 'Send activation email',
    busy: 'Sending…',
    done: 'Request received',
    message: 'If this email has an account that still needs activation, a new link will be sent to it.',
  },
}

function linkToken() {
  return new URLSearchParams(window.location.hash.slice(1)).get('token') ?? ''
}

export function AccountSecurityPage({ action }: { action: keyof typeof copy }) {
  const [token, setToken] = useState(linkToken)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [success, setSuccess] = useState(false)
  const [unusable, setUnusable] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const consume = action === 'activate' || action === 'reset-password'
  const content = copy[action]
  const matches = !!confirm && password === confirm
  const longEnough = [...password].length >= 8
  const passwordProblem = newPasswordProblem(password)
  const passwordError = password || submitted ? passwordProblem : ''
  const confirmError = (confirm || submitted) && !matches ? PASSWORDS_DIFFER : ''
  const ready = !passwordProblem && matches

  useEffect(() => {
    window.history.replaceState(window.history.state, '', window.location.pathname)
    const linkOpened = () => {
      const next = linkToken()
      window.history.replaceState(window.history.state, '', window.location.pathname)
      if (!next) return
      setToken(next)
      setUnusable(false)
      setSuccess(false)
      setSubmitted(false)
      setError('')
      setPassword('')
      setConfirm('')
    }
    window.addEventListener('hashchange', linkOpened)
    return () => window.removeEventListener('hashchange', linkOpened)
  }, [])
  useEffect(() => {
    if (!token || (action !== 'activate' && action !== 'reset-password')) return
    const controller = new AbortController()
    accountLinkUsable(action, token, controller.signal)
      .then((usable) => {
        if (controller.signal.aborted || usable !== false) return
        setUnusable(true)
        setToken('')
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [action, token])
  useEffect(() => {
    if (success || unusable) heading.current?.focus()
  }, [success, unusable])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    setSubmitted(true)
    setError('')
    if (consume && !ready) {
      event.currentTarget.querySelector<HTMLInputElement>(passwordProblem ? '#new-password' : '#confirm-password')?.focus()
      return
    }
    submitting.current = true
    setBusy(true)
    try {
      if (consume) await completeAccountAction(action, token, password)
      else await api.post(`/auth/${action}`, { email: email.trim() })
      setSuccess(true)
      setToken('')
      setPassword('')
      setConfirm('')
      setEmail('')
      toast.success(consume ? content.done : 'Request received.')
    } catch (failure) {
      const detail = getApiErrorMessage(failure, 'Unable to connect. Please try again.')
      if (consume && getApiStatus(failure) === 400 && detail === 'Invalid, expired or used link') {
        setUnusable(true)
        setToken('')
        setPassword('')
        setConfirm('')
        return
      }
      setError(consume || getApiStatus(failure) === 429 ? detail : 'Unable to send the request. Please try again.')
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  if (success)
    return (
      <PublicAuthCard icon={consume ? ShieldCheck : Mail} tone="success" title={content.done} description={content.message} headingRef={heading}>
        {consume ? <Button asChild><Link to="/login">Sign in</Link></Button> : <ReturnToSignIn />}
      </PublicAuthCard>
    )
  if (consume && (!token || unusable))
    return (
      <PublicAuthCard icon={Unlink} title="You need a new link" description="This one is missing, expired or already used." headingRef={heading}>
        <Button asChild>
          <Link to={action === 'activate' ? '/resend-activation' : '/forgot-password'}>Request a new link</Link>
        </Button>
        <ReturnToSignIn />
      </PublicAuthCard>
    )
  return (
    <PublicAuthCard icon={consume ? KeyRound : Mail} title={content.title} description={content.description} headingRef={heading}>
      <form onSubmit={submit} aria-busy={busy}>
        <fieldset disabled={busy} className="m-0 grid min-w-0 gap-5 border-0 p-0">
          {consume ? (
            <>
              <FormField label="New password" htmlFor="new-password" error={passwordError}>
                <PasswordInput
                  id="new-password"
                  label="new password"
                  name="newPassword"
                  required
                  autoComplete="new-password"
                  aria-describedby="password-rules new-password-error"
                  aria-invalid={!!passwordError || undefined}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </FormField>
              <FormField label="Confirm new password" htmlFor="confirm-password" error={confirmError}>
                <PasswordInput
                  id="confirm-password"
                  label="confirmed password"
                  name="confirmPassword"
                  required
                  autoComplete="new-password"
                  aria-describedby="confirm-password-error"
                  aria-invalid={!!confirmError || undefined}
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                />
              </FormField>
              <div id="password-rules" className="grid gap-3">
                <ul className="m-0 grid list-none gap-2 p-0">
                  {([[longEnough, 'At least 8 characters'], [matches, 'Both passwords match']] as const).map(([met, text]) => (
                    <li key={text} data-met={met} className={cn('flex items-center gap-2 text-small', met ? 'text-foreground' : 'text-muted-foreground')}>
                      {met ? <Check className="size-4 text-success" aria-hidden="true" /> : <Circle className="size-4" aria-hidden="true" />}
                      <span>{text}<span className="sr-only">{met ? ': met' : ': not yet met'}</span></span>
                    </li>
                  ))}
                </ul>
                <p className="m-0 text-caption text-muted-foreground">Don’t use a common password, your name or your email address.</p>
              </div>
            </>
          ) : (
            <FormField label="Company email" htmlFor="email">
              <Input id="email" name="email" required type="email" autoComplete="email" placeholder="you@company.com" value={email} onChange={(event) => setEmail(event.target.value)} />
            </FormField>
          )}
          {error && <Notice tone="danger" role="alert">{error}</Notice>}
          <Button type="submit" disabled={busy || (consume && !ready)}>{busy ? content.busy : content.submit}</Button>
        </fieldset>
      </form>
      {action === 'resend-activation' && (
        <p className="m-0 flex flex-wrap items-center justify-center gap-x-1.5 text-small text-muted-foreground">
          Already activated?
          <Link className="public-auth-helper inline-flex min-h-11 items-center text-primary" to="/forgot-password">Forgot your password?</Link>
        </p>
      )}
      <ReturnToSignIn />
    </PublicAuthCard>
  )
}
