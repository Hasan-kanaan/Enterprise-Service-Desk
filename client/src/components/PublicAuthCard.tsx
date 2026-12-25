import type { ReactNode, Ref } from 'react'
import { ArrowLeft, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

export function PublicAuthCard({
  icon: Icon,
  tone = 'primary',
  title,
  description,
  size = 'narrow',
  headingRef,
  children,
}: {
  icon: LucideIcon
  tone?: 'primary' | 'success'
  title: string
  description?: ReactNode
  size?: 'narrow' | 'medium' | 'wide'
  headingRef?: Ref<HTMLHeadingElement>
  children?: ReactNode
}) {
  return (
    <section
      className={cn(
        'public-auth-card m-auto grid w-full min-w-0 gap-6 rounded-2xl border border-border bg-card p-8 max-sm:p-5 max-sm:[&_[data-slot=button]]:min-h-11 max-sm:[&_input:not([type=checkbox])]:h-11 max-sm:[&_input:not([type=checkbox])]:text-base',
        { narrow: 'max-w-[400px]', medium: 'max-w-[504px]', wide: 'max-w-[520px]' }[size],
      )}
    >
      <header className="grid gap-1.5">
        <span
          className={cn(
            'mb-3 flex size-10 items-center justify-center rounded-lg',
            tone === 'success' ? 'bg-success-soft text-success' : 'bg-primary-soft text-primary',
          )}
        >
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <h1 ref={headingRef} tabIndex={-1} className="m-0 text-h1 outline-none">{title}</h1>
        {description && <p className="m-0 text-body text-muted-foreground">{description}</p>}
      </header>
      {children}
    </section>
  )
}

export function CardFooterRow({ children }: { children: ReactNode }) {
  return <div className="flex justify-center border-t border-border pt-3">{children}</div>
}

export function ReturnToSignIn() {
  return (
    <nav className="public-auth-navigation flex justify-center border-t border-border pt-3" aria-label="Sign-in navigation">
      <Link
        to="/login"
        className="inline-flex min-h-11 items-center gap-2 rounded-sm px-2 text-label text-primary no-underline outline-none hover:underline hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to sign in
      </Link>
    </nav>
  )
}
