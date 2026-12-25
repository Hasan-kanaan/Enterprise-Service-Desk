import { useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { useAppDispatch } from '@/hooks/storeHooks'
import { finishSignOut, getSignOutProblem, onSignOutProblem } from '@/services/sign-out'
import { signInInstead } from '@/store/authSlice'

export function UnfinishedSignOut() {
  const problem = useSyncExternalStore(onSignOutProblem, getSignOutProblem)
  const [trying, setTrying] = useState(false)
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  if (!problem)
    return (
      <main className="session-state">
        <p role="status">Signing you out…</p>
      </main>
    )
  return (
    <main className="session-state">
      <h1>We couldn't finish signing you out</h1>
      <p role="alert">
        {problem === 'unreachable' ? "The server can't be reached." : 'The server had a problem.'}{' '}
        Keep this page open or try again.
      </p>
      <div className="button-row">
        <Button
          disabled={trying}
          onClick={() => {
            setTrying(true)
            void finishSignOut().finally(() => setTrying(false))
          }}
        >
          {trying ? 'Trying…' : 'Try again'}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            dispatch(signInInstead())
            navigate('/login', { replace: true })
          }}
        >
          Go to sign in
        </Button>
      </div>
    </main>
  )
}
