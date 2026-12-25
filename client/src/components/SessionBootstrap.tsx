import { PublicCardSkeleton } from './PublicCardSkeleton'
import { SkeletonState } from './Skeleton'
import { useEffect, useState, type ReactNode } from 'react'
import { useAppDispatch, useAppSelector } from '@/hooks/storeHooks'
import { useLocation } from 'react-router-dom'
import { UnfinishedSignOut } from '@/components/UnfinishedSignOut'
import { clearSession, refreshSession, sessionCoordinator } from '@/services/api'
import { finishSignOut, startSignOutRetries } from '@/services/sign-out'
import { SessionCoordinationError } from '@/services/session-coordinator'
import { sessionChecking, sessionRestoreFailed } from '@/store/authSlice'
import { PublicFrame } from '@/layouts/PublicLayout'
import { Button } from '@/components/ui/button'

const publicPaths = ['/activate', '/reset-password', '/forgot-password', '/resend-activation', '/unsubscribe', '/privacy']

export function SessionBootstrap({ children }: { children: ReactNode }) {
  const status = useAppSelector((state) => state.auth.status)
  const leaving = useAppSelector((state) => state.auth.ending === 'leaving')
  const { pathname } = useLocation()
  const dispatch = useAppDispatch()
  const [recoveryMessage, setRecoveryMessage] = useState(
    'Check your connection and try again.',
  )
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    const restored = sessionCoordinator.resumeLeaving() ? Promise.resolve(null) : refreshSession()
    void restored.then(() => {
      if (sessionCoordinator.unfinished()) void finishSignOut()
    }).catch((error: unknown) => {
      if (active) {
        setRecoveryMessage(
          error instanceof SessionCoordinationError
            ? error.message
            : 'Check your connection and try again.',
        )
        dispatch(sessionRestoreFailed())
      }
    })
    return () => {
      active = false
    }
  }, [attempt, dispatch])
  useEffect(() => (leaving ? startSignOutRetries() : undefined), [leaving])
  if (status === 'leaving' && !publicPaths.includes(pathname)) return <UnfinishedSignOut />
  if (status === 'checking')
    return pathname === '/login' ? (
      <PublicCardSkeleton label="Opening your workspace..." split />
    ) : pathname === '/setup' || publicPaths.includes(pathname) ? (
      <PublicFrame><PublicCardSkeleton label="Opening your workspace..." /></PublicFrame>
    ) : (
      <SkeletonState variant="page" label="Opening your workspace..." />
    )
  if (status === 'error')
    return (
      <main className="session-state">
        <h1>Unable to connect</h1>
        <p>{recoveryMessage}</p>
        <div className="button-row">
          <Button
            onClick={() => {
              dispatch(sessionChecking())
              setAttempt((value) => value + 1)
            }}
          >
            Try again
          </Button>
          <Button variant="secondary" onClick={clearSession}>
            Go to sign in
          </Button>
        </div>
      </main>
    )
  return children
}
