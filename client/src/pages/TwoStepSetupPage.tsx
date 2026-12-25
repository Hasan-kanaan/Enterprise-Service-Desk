import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Navigate, useNavigate } from 'react-router-dom'
import { CardFooterRow, PublicAuthCard } from '@/components/PublicAuthCard'
import { RecoveryCodes, TwoStepSetup } from '@/components/TwoStepSetup'
import { Button } from '@/components/ui/button'
import { useAppDispatch, useAppSelector } from '@/hooks/storeHooks'
import { logout } from '@/services/auth.service'
import { profileUpdated } from '@/store/authSlice'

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
  if (codes)
    return (
      <PublicAuthCard icon={ShieldCheck} tone="success" size="medium" title="Save your recovery codes" description="Each one signs you in once if you lose your phone.">
        <RecoveryCodes codes={codes} onDone={finish} doneLabel="I saved these codes, continue" />
      </PublicAuthCard>
    )
  return (
    <PublicAuthCard
      icon={ShieldCheck}
      size="medium"
      title="Set up two-step sign-in"
      description="Your account needs it. You’ll enter a code from your phone when you sign in."
    >
      <TwoStepSetup onFinished={(recoveryCodes) => (recoveryCodes ? setCodes(recoveryCodes) : finish())} />
      <CardFooterRow>
        <Button type="button" variant="link" className="min-h-11" onClick={() => void logout()}>Sign out</Button>
      </CardFooterRow>
    </PublicAuthCard>
  )
}
