import { Eye, EyeOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { toast } from 'sonner'
import { completeMfaLogin, getSetupStatus, login } from '@/services/auth.service'
import { CodeField } from '@/components/TwoStepSetup'
import { validCode } from '@/services/mfa.service'
import type { MfaChallenge } from '@/types/auth'
import { useAppSelector } from '@/hooks/storeHooks'
import { getApiErrorMessage, isServerUnreachable } from '@/services/api'
import { returnPath } from '@/lib/return-page'
import { PublicCardSkeleton } from '@/components/PublicCardSkeleton'
import { BrandMark } from '@/components/BrandMark'
import { Notice } from '@/components/patterns/Notice'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

// Pasted emails often carry a space (QA m2).
const loginSchema = z.object({ email: z.string().trim().email('Enter a valid company email'), password: z.string().min(1, 'Enter your password') })
type LoginForm = z.infer<typeof loginSchema>
const UNREACHABLE = "Can't reach the server. Check your connection and try again."
const signInError = (error: unknown, fallback: string) =>
  isServerUnreachable(error) ? UNREACHABLE : getApiErrorMessage(error, fallback)

export function LoginPage() {
  const [setupAvailable, setSetupAvailable] = useState<boolean | null>(null)
  const [statusError, setStatusError] = useState('')
  const [statusAttempt, setStatusAttempt] = useState(0)
  useEffect(() => {
    let active = true
    getSetupStatus().then(({ available }) => { if (active) setSetupAvailable(available) }).catch((error: unknown) => { if (active) setStatusError(isServerUnreachable(error) ? UNREACHABLE : 'The server had a problem. Try again in a moment.') })
    return () => { active = false }
  }, [statusAttempt])
  const [showPassword, setShowPassword] = useState(false)
  const user = useAppSelector((state) => state.auth.user)
  const navigate = useNavigate()
  const location = useLocation()
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<LoginForm>({ resolver: zodResolver(loginSchema) })
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null)
  const [code, setCode] = useState('')
  const [useRecovery, setUseRecovery] = useState(false)
  const [verifying, setVerifying] = useState(false)
  /** Shown under the form until the next attempt, not as a passing toast (QA m3). */
  const [formError, setFormError] = useState('')
  const signedInTo = (userId: number) => navigate(returnPath(location.state, userId), { replace: true })
  const onSubmit = async (values: LoginForm) => {
    setFormError('')
    try {
      const result = await login(values)
      if ('mfaRequired' in result) {
        setChallenge(result)
        setCode('')
        setUseRecovery(false)
        return
      }
      toast.success('Signed in successfully')
      signedInTo(result.user.id)
    } catch (error) {
      setFormError(signInError(error, 'Unable to sign in. Check your credentials and try again.'))
    }
  }
  const submitCode = async () => {
    if (!challenge || verifying) return
    setVerifying(true)
    setFormError('')
    try {
      const result = await completeMfaLogin(challenge.challenge, code)
      toast.success('Signed in successfully')
      if (result.recoveryCodesLeft !== undefined)
        toast.info(`Recovery code used: ${result.recoveryCodesLeft} left. Create new ones from your profile.`)
      signedInTo(result.user.id)
    } catch (error) {
      const message = signInError(error, 'The code is not valid.')
      setFormError(message)
      setCode('')
      if (/expired|Sign in again/i.test(message)) setChallenge(null)
    } finally {
      setVerifying(false)
    }
  }

  if (user) return <Navigate to={returnPath(location.state, user.id)} replace />

  if (statusError) return <section role="alert" className="grid min-h-svh place-content-center gap-3 p-6 text-body"><h1 className="m-0 text-h1">Sign in</h1>{statusError} <Button variant="secondary" onClick={() => { setStatusError(''); setStatusAttempt((value) => value + 1) }}>Try again</Button></section>
  if (setupAvailable === null) return <PublicCardSkeleton label="Checking setup availability..." split />
  if (setupAvailable) return <Navigate to="/setup" replace />

  const helperLink = 'public-auth-helper inline-flex min-h-11 items-center rounded-sm text-small text-primary no-underline outline-none hover:underline hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring'
  const privacy = (
    <p className="m-0 text-caption text-muted-foreground">
      © Kino · <Link to="/privacy" className="inline-flex min-h-11 items-center rounded-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">Privacy notice</Link>
    </p>
  )
  return (
    <section className="grid min-h-svh w-full lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-border bg-card px-12 py-10 lg:flex">
        <div aria-hidden="true" className="pointer-events-none absolute -top-40 -left-40 size-[520px] rounded-full bg-primary/15 blur-3xl" />
        <div className="relative"><BrandMark /></div>
        <div className="relative grid max-w-[480px] gap-4">
          <p className="m-0 text-overline text-primary uppercase">Internal service desk</p>
          <p className="m-0 text-display whitespace-pre-line text-foreground">{'Every request,\nhandled.'}</p>
          <p className="m-0 text-body text-muted-foreground">One workspace for employees, agents, managers and admins.</p>
        </div>
        <div className="relative">{privacy}</div>
      </div>
      {/* Right: the sign-in card. On phones the brand and footer move around it. */}
      <div className="flex flex-col items-center justify-center gap-8 px-5 py-10">
        <div className="self-start lg:hidden"><BrandMark /></div>
        <div className="w-full max-w-[400px] rounded-2xl border border-border bg-card p-8 shadow-sm">
          <div className="mb-6 grid gap-1">
            <h1 className="m-0 text-h1">Sign in</h1>
            {!challenge && <p className="m-0 text-body text-muted-foreground">Use your company email and password.</p>}
          </div>
          {challenge ? (
            <form className="grid gap-5" onSubmit={(event) => { event.preventDefault(); void submitCode() }}>
              <p className="m-0 text-body text-muted-foreground">
                {useRecovery ? 'Enter one of your recovery codes. Each works once.' : 'Enter the 6-digit code from your authenticator app.'}
              </p>
              <CodeField key={useRecovery ? 'recovery' : 'app'} value={code} onChange={setCode} recovery={useRecovery} label={useRecovery ? 'Recovery code' : 'Authentication code'} autoFocus />
              {formError && <Notice tone="danger" role="alert">{formError}</Notice>}
              <Button className="w-full" type="submit" disabled={verifying || (useRecovery ? code.replace(/[\s-]/g, '').length < 10 : !validCode(code))}>{verifying ? 'Checking…' : 'Verify'}</Button>
              <div className="grid justify-items-start">
                <button type="button" className={helperLink} onClick={() => { setUseRecovery(!useRecovery); setCode('') }}>{useRecovery ? 'Use your authenticator app' : 'Use a recovery code'}</button>
                <button type="button" className={helperLink} onClick={() => { setChallenge(null); setFormError('') }}>Back to sign in</button>
              </div>
            </form>
          ) : (
            <form className="grid gap-5" onSubmit={handleSubmit(onSubmit)}>
              <label className="grid gap-1.5 text-label">
                Company email
                <Input {...register('email')} inputMode="email" autoCapitalize="none" spellCheck={false} placeholder="you@company.com" autoComplete="username" aria-invalid={!!errors.email || undefined} />
                {errors.email && <span className="text-caption text-danger">{errors.email.message}</span>}
              </label>
              {/* "Forgot password?" sits on the label's row; the label still wraps its input. */}
              <div className="relative">
                <label className="grid gap-1.5 text-label">
                  Password
                  <span className="relative">
                    <Input {...register('password')} className="pr-11" type={showPassword ? 'text' : 'password'} placeholder="Enter your password" autoComplete="current-password" aria-invalid={!!errors.password || undefined} />
                    <button type="button" className="absolute top-0 right-0 flex h-[38px] w-11 cursor-pointer items-center justify-center rounded-md text-placeholder outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button>
                  </span>
                  {errors.password && <span className="text-caption text-danger">{errors.password.message}</span>}
                </label>
                <Link className={`${helperLink} absolute -top-[13px] right-0`} to="/forgot-password">Forgot password?</Link>
              </div>
              {formError && <Notice tone="danger" role="alert">{formError}</Notice>}
              <Button className="w-full" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Signing in…' : 'Sign in'}</Button>
              <div className="border-t border-border pt-1 text-center">
                <Link className={helperLink} to="/resend-activation">Didn't get your activation email?</Link>
              </div>
            </form>
          )}
        </div>
        <div className="lg:hidden">{privacy}</div>
      </div>
    </section>
  )
}
