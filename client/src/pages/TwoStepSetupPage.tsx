import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useAppDispatch, useAppSelector } from '@/hooks/storeHooks'
import { profileUpdated } from '@/store/authSlice'
import { logout } from '@/services/auth.service'
import { RecoveryCodes, TwoStepSetup } from '@/components/TwoStepSetup'
import '@/public-auth.css'

/** Required people land here after signing in until an authenticator is set up. */
export function TwoStepSetupPage() {
  const user = useAppSelector((state) => state.auth.user)
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const [codes, setCodes] = useState<string[] | null>(null)
  if (!user) return <Navigate to="/login" replace />
  if (!user.mfaSetupRequired && !codes) return <Navigate to="/dashboard" replace />
  const finish = () => {
    dispatch(profileUpdated({ mfaSetupRequired: false }))
    navigate('/dashboard', { replace: true })
  }
  return (
    <section className="mx-auto w-full max-w-lg rounded-2xl border border-white/70 bg-white/85 p-7 shadow-2xl shadow-slate-900/10 sm:p-9 dark:border-slate-700/70 dark:bg-slate-900/80">
      <div className="mb-6">
        <div className="mb-4 inline-flex rounded-xl bg-cyan-50 p-3 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300"><ShieldCheck className="size-5" /></div>
        <h1 className="text-2xl font-semibold tracking-tight">Set up two-step sign-in</h1>
        <p className="mt-2 text-sm leading-6 text-slate-500 dark:text-slate-400">
          Your account needs a code from an authenticator app as well as your password. Set it up to continue.
        </p>
      </div>
      {codes ? (
        <RecoveryCodes codes={codes} onDone={finish} doneLabel="I saved these codes, continue" />
      ) : (
        <TwoStepSetup onFinished={(recoveryCodes) => (recoveryCodes ? setCodes(recoveryCodes) : finish())} />
      )}
      <p className="mt-6">
        <button type="button" className="public-auth-helper" onClick={() => void logout()}>Sign out</button>
      </p>
    </section>
  )
}
