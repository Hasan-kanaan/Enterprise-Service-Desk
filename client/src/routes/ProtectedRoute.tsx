import { Lock } from 'lucide-react'
import { Navigate, Outlet, useLocation, Link } from 'react-router-dom'
import { lastPerson, type ReturnPage } from '@/lib/return-page'
import { useAppSelector } from '@/hooks/storeHooks'
import type { UserRole } from '@/types/auth'
import { Button } from '@/components/ui/button'
export function ProtectedRoute({ roles }: { roles?: UserRole[] }) {
  const { accessToken, user, ending } = useAppSelector((state) => state.auth)
  const location = useLocation()
  if (!accessToken || !user)
    return (
      <Navigate
        to="/login"
        replace
        state={
          ending === 'leaving' || ending === 'left'
            ? null
            : ({ from: location.pathname + location.search, owner: lastPerson() } satisfies ReturnPage)
        }
      />
    )
  if (user.passwordChangeRequired && !/^\/profile(\/|$)/.test(location.pathname)) return <Navigate to="/profile" replace />
  if (!user.passwordChangeRequired && user.mfaSetupRequired && location.pathname !== '/two-step-setup')
    return <Navigate to="/two-step-setup" replace />
  if (roles && !roles.includes(user.role))
    return (
      <section className="m-auto grid min-h-[50vh] content-center justify-items-center gap-2 px-6 text-center">
        <span className="mb-2 flex size-11 items-center justify-center rounded-full bg-surface-3 text-muted-foreground">
          <Lock className="size-5" aria-hidden="true" />
        </span>
        <h1 className="m-0 text-h1">This page is not available for your account</h1>
        <p className="m-0 text-body text-muted-foreground">Your role doesn’t include it.</p>
        <Button asChild className="mt-3 max-sm:min-h-11">
          <Link to="/dashboard">Back to dashboard</Link>
        </Button>
      </section>
    )
  return <Outlet key={`${user.id}:${user.role}`} />
}
