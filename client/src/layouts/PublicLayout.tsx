import { Suspense, type ReactNode } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { BrandMark } from '@/components/BrandMark'
import { PublicCardSkeleton } from '@/components/PublicCardSkeleton'

export function PublicFrame({ children }: { children: ReactNode }) {
  const onNotice = useLocation().pathname === '/privacy'
  return (
    <main className="flex min-h-svh flex-col bg-background text-foreground">
      <header className="flex shrink-0 items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <BrandMark />
        <Link
          to={onNotice ? '/login' : '/privacy'}
          className={`inline-flex min-h-11 shrink-0 items-center rounded-sm text-small no-underline outline-none hover:underline hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring ${onNotice ? 'text-primary' : 'text-muted-foreground hover:text-foreground'}`}
        >
          {onNotice ? 'Back to sign in' : 'Privacy notice'}
        </Link>
      </header>
      <div className="flex flex-1 px-5 pt-4 pb-16 max-sm:px-3 max-sm:pb-8">{children}</div>
    </main>
  )
}

export function PublicLayout() {
  if (useLocation().pathname === '/login')
    return (
      <main className="min-h-svh bg-background text-foreground">
        <Suspense fallback={<PublicCardSkeleton label="Loading…" split />}><Outlet /></Suspense>
      </main>
    )
  return (
    <PublicFrame>
      <Suspense fallback={<PublicCardSkeleton label="Loading…" />}><Outlet /></Suspense>
    </PublicFrame>
  )
}
