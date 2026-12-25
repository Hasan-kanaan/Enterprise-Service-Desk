import { useCallback, useEffect, useRef, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { CircleAlert, Mail, ShieldCheck } from 'lucide-react'
import { useForm, useWatch } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField } from '@/components/patterns/FormField'
import { Notice } from '@/components/patterns/Notice'
import { PasswordInput } from '@/components/patterns/PasswordInput'
import { PublicAuthCard, ReturnToSignIn } from '@/components/PublicAuthCard'
import { PublicCardSkeleton } from '@/components/PublicCardSkeleton'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { getApiErrorMessage } from '@/services/api'
import { getSetupStatus, setupInitialAdmin } from '@/services/auth.service'

const setupSchema = z.object({
  displayName: z.string().trim().min(1, 'Enter a display name.').max(100, 'Use at most 100 characters.'),
  jobTitle: z.string().trim().min(1, 'Enter a job title.').max(100, 'Use at most 100 characters.'),
  setupSecret: z.string().min(1, 'Enter the setup secret.').max(512),
  email: z.string().trim().email('Enter a valid company email'),
  restart: z.boolean(),
})
type SetupForm = z.infer<typeof setupSchema>
type SetupIdentity = Pick<SetupForm, 'displayName' | 'jobTitle' | 'email'>
const identityOf = (values: SetupIdentity): SetupIdentity => ({
  displayName: values.displayName.trim(),
  jobTitle: values.jobTitle.trim(),
  email: values.email.trim().toLowerCase(),
})
const identityChanged = (values: SetupIdentity, previous: SetupIdentity) => {
  const current = identityOf(values)
  return current.displayName !== previous.displayName || current.jobTitle !== previous.jobTitle || current.email !== previous.email
}

export function SetupPage() {
  const [available, setAvailable] = useState<boolean | null>(null)
  const [statusError, setStatusError] = useState(false)
  const [delivery, setDelivery] = useState<'SENT' | 'FAILED' | null>(null)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<SetupIdentity | null>(null)
  const [recovering, setRecovering] = useState(false)
  const submitting = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const { register, control, setValue, handleSubmit, formState: { errors, isSubmitting } } = useForm<SetupForm>({
    resolver: zodResolver(setupSchema),
    defaultValues: { displayName: '', jobTitle: '', email: '', setupSecret: '', restart: false },
  })
  const [displayName, jobTitle, email, restart] = useWatch({ control, name: ['displayName', 'jobTitle', 'email', 'restart'] })
  const unchanged = !!sent && !identityChanged({ displayName, jobTitle, email }, sent)
  const blocked = !!sent && (!restart || unchanged)
  const check = useCallback(
    () =>
      getSetupStatus()
        .then((status) => {
          setAvailable(status.available)
          setStatusError(false)
        })
        .catch(() => setStatusError(true)),
    [],
  )
  useEffect(() => void check(), [check])
  useEffect(() => {
    if (delivery) heading.current?.focus()
  }, [delivery])

  const send = async (values: SetupForm) => {
    if (sent && (!values.restart || !identityChanged(values, sent))) return
    setError('')
    try {
      const result = await setupInitialAdmin({ ...values, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })
      setSent(identityOf(values))
      setValue('restart', false)
      setDelivery(result.delivery)
      if (result.delivery === 'SENT') toast.success('Activation email sent')
      else toast.error('Could not send the activation email')
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Setup is unavailable or the account details could not be saved.'))
      getSetupStatus().then((status) => setAvailable(status.available)).catch(() => {})
    }
  }

  if (statusError)
    return (
      <PublicAuthCard icon={CircleAlert} title="Can’t check setup right now" description="Try again in a moment.">
        <Button variant="secondary" onClick={() => void check()}>Try again</Button>
        <ReturnToSignIn />
      </PublicAuthCard>
    )
  if (available === null) return <PublicCardSkeleton label="Checking setup availability…" />
  if (!available)
    return (
      <PublicAuthCard icon={ShieldCheck} title="Setup is complete" description="A super admin already exists.">
        <ReturnToSignIn />
      </PublicAuthCard>
    )

  const correction = (
    <label
      htmlFor="setup-restart"
      data-selected={restart}
      className={cn('setup-restart flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3', restart ? 'border-primary bg-primary-soft' : 'border-border')}
    >
      <Checkbox
        id="setup-restart"
        name="restart"
        className="mt-0.5"
        checked={restart}
        disabled={isSubmitting}
        onCheckedChange={(checked) => setValue('restart', checked === true)}
        aria-describedby="restart-description"
      />
      <span className="grid gap-0.5">
        <span className="text-label">Correct the details I sent</span>
        <span id="restart-description" className="text-caption text-muted-foreground">Earlier activation links stop working. This is not a resend.</span>
      </span>
    </label>
  )

  if (delivery && !restart) {
    const ok = delivery === 'SENT'
    return (
      <PublicAuthCard
        icon={Mail}
        tone={ok ? 'success' : 'primary'}
        size="wide"
        headingRef={heading}
        title={ok ? 'Check your email' : 'The email didn’t go out'}
        description={ok ? 'Open the link, choose your password, then sign in.' : 'Your details are saved.'}
      >
        {ok ? (
          <Notice tone="success" role="status" className="setup-delivery" title="Activation email sent">Sent to {sent?.email}.</Notice>
        ) : (
          <>
            <Notice tone="danger" role="alert" className="setup-delivery" title="Could not send the email">
              Check the mail settings on the server, then ask for another one.
            </Notice>
            <Button asChild><Link to="/resend-activation">Request another email</Link></Button>
          </>
        )}
        {correction}
        <ReturnToSignIn />
      </PublicAuthCard>
    )
  }

  const text = (name: 'displayName' | 'jobTitle' | 'email' | 'setupSecret') => ({
    id: name,
    required: true,
    'aria-invalid': !!errors[name] || undefined,
    'aria-describedby': `${name}-error`,
    ...register(name),
  })
  return (
    <PublicAuthCard icon={ShieldCheck} size="wide" title="Create the super admin" description="The first account. It can only be created once.">
      <form
        noValidate
        aria-busy={isSubmitting}
        onSubmit={(event) => {
          event.preventDefault()
          if (submitting.current) return
          submitting.current = true
          void handleSubmit(send)(event).finally(() => {
            submitting.current = false
          })
        }}
      >
        <fieldset className="m-0 grid min-w-0 gap-5 border-0 p-0" disabled={isSubmitting}>
          <div className="grid gap-5 sm:grid-cols-2 sm:gap-4">
            <FormField label="Display name" htmlFor="displayName" error={errors.displayName?.message}>
              <Input {...text('displayName')} maxLength={100} autoComplete="name" />
            </FormField>
            <FormField label="Job title" htmlFor="jobTitle" error={errors.jobTitle?.message}>
              <Input {...text('jobTitle')} maxLength={100} autoComplete="organization-title" />
            </FormField>
          </div>
          <FormField label="Work email" htmlFor="email" error={errors.email?.message}>
            <Input {...text('email')} type="email" autoComplete="email" placeholder="admin@company.com" />
          </FormField>
          <FormField label="Setup secret" htmlFor="setupSecret" error={errors.setupSecret?.message}>
            <PasswordInput {...text('setupSecret')} label="setup secret" autoComplete="off" maxLength={512} />
          </FormField>
          {sent || recovering ? (
            correction
          ) : (
            <Button type="button" variant="link" className="w-fit" onClick={() => setRecovering(true)}>Already sent one? Correct it</Button>
          )}
          {unchanged && <p role="status" className="m-0 text-caption text-muted-foreground">Change the name, job title or email first.</p>}
          {error && <Notice tone="danger" role="alert">{error}</Notice>}
          <Button type="submit" disabled={isSubmitting || blocked}>
            {isSubmitting ? 'Sending…' : restart || sent ? 'Send again with corrections' : 'Send activation email'}
          </Button>
        </fieldset>
      </form>
    </PublicAuthCard>
  )
}
