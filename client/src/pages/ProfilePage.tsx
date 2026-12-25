import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Bell, ChevronRight, Database, KeyRound, UserRound } from 'lucide-react'
import { MyDataPanel } from '@/components/MyDataPanel'
import { NotificationSettingsPanel, type EmailDraft } from '@/components/NotificationSettingsPanel'
import { PasswordForm } from '@/components/PasswordForm'
import { ProfileDetails } from '@/components/ProfileDetails'
import { SessionsPanel } from '@/components/SessionsPanel'
import { TwoStepPanel } from '@/components/TwoStepPanel'
import { Notice } from '@/components/patterns/Notice'
import { PageHeader } from '@/components/patterns/PageHeader'
import { useAppSelector } from '@/hooks/storeHooks'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { cn } from '@/lib/utils'

const sections = [
  { id: 'details', label: 'Profile', hint: 'Your name, contact details and line managers', icon: UserRound },
  { id: 'security', label: 'Password and sign-in', hint: 'Password, two-step sign-in and devices', icon: KeyRound },
  { id: 'notifications', label: 'Email notifications', hint: 'Which updates also go to your email', icon: Bell },
  { id: 'data', label: 'Your data', hint: 'Download a copy of your data', icon: Database },
] as const

const beforePasswordChange = ['details', 'security']
const backClass =
  '-ml-1 inline-flex min-h-8 w-fit cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1 text-small text-muted-foreground no-underline outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11'

export function ProfilePage() {
  const { section } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const phone = useMediaQuery('(max-width: 639px)')
  const user = useAppSelector((state) => state.auth.user)
  const [emailDraft, setEmailDraft] = useState<EmailDraft>({})
  const from = (location.state as { profileReturnTo?: unknown } | null)?.profileReturnTo
  const canGoBack = typeof from === 'string' && /^\/(tickets|work|work-history|admin|dashboard|settings|notifications)([/?#]|$)/.test(from) && window.history.state?.idx > 0
  const locked = !!user?.passwordChangeRequired
  const available = sections.filter(({ id }) => !locked || beforePasswordChange.includes(id))

  if (!section && location.hash === '#notification-settings' && !locked)
    return <Navigate to="/profile/notifications" replace state={location.state} />
  if (section && !available.some(({ id }) => id === section))
    return <Navigate to="/profile" replace state={location.state} />

  const choosing = phone && !section && !locked
  const active = section ?? (locked ? 'security' : 'details')
  const title = phone && !choosing ? sections.find(({ id }) => id === active)!.label : 'Account settings'
  return (
    <div className="profile-page grid min-w-0 gap-6">
      <div className="grid gap-2">
        {phone && section ? (
          <Link to="/profile" replace state={location.state} className={backClass}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            Account settings
          </Link>
        ) : (
          <button type="button" className={backClass} onClick={() => (canGoBack ? navigate(-1) : navigate('/dashboard', { replace: true }))}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            {canGoBack ? 'Back' : 'Back to workspace'}
          </button>
        )}
        <PageHeader title={title} description={phone && !choosing ? undefined : 'Your profile, password, sign-in and email settings.'} />
      </div>
      {locked && (
        <Notice tone="warning" role="status">Your administrator reset your password. Change it before continuing.</Notice>
      )}
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[220px_minmax(0,760px)] lg:gap-8">
        {(!phone || choosing || locked) && (
          <nav aria-label="Account settings sections" className="min-w-0 lg:sticky lg:top-6">
            <ul
              className={cn(
                'm-0 list-none p-0',
                phone ? 'grid divide-y divide-border overflow-hidden rounded-lg border border-border bg-card' : 'flex flex-wrap gap-1 lg:grid lg:gap-0.5',
              )}
            >
              {available.map(({ id, label, hint, icon: Icon }) => (
                <li key={id}>
                  <Link
                    to={`/profile/${id}`}
                    replace
                    state={location.state}
                    aria-current={!choosing && active === id ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-2.5 text-small text-foreground no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      phone
                        ? 'min-h-16 px-4 py-3 focus-visible:ring-inset'
                        : cn('min-h-9 rounded-md px-3 text-muted-foreground hover:bg-surface-2 hover:text-foreground', active === id && 'bg-surface-3 font-medium text-foreground'),
                    )}
                  >
                    <Icon className={cn('size-4 shrink-0', !choosing && active === id && 'text-primary')} aria-hidden="true" />
                    {phone ? (
                      <>
                        <span className="grid min-w-0 flex-1 gap-0.5">
                          <span className="text-body font-medium">{label}</span>
                          <span className="text-caption text-muted-foreground">{hint}</span>
                        </span>
                        <ChevronRight className="size-4 shrink-0 text-placeholder" aria-hidden="true" />
                      </>
                    ) : (
                      label
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {!choosing && (
          <div className="grid min-w-0 gap-5">
            {active === 'details' && <ProfileDetails />}
            {active === 'security' && (
              <>
                <PasswordForm />
                {!locked && <TwoStepPanel />}
                {!locked && <SessionsPanel />}
              </>
            )}
            {active === 'notifications' && <NotificationSettingsPanel draft={emailDraft} setDraft={setEmailDraft} />}
            {active === 'data' && <MyDataPanel />}
          </div>
        )}
      </div>
    </div>
  )
}
