import { SearchX } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'

export function NotFoundPage({ signedIn }: { signedIn: boolean }) {
  return (
    <section className="m-auto grid min-h-[50vh] content-center justify-items-center gap-2 px-6 text-center">
      <span className="mb-2 flex size-11 items-center justify-center rounded-full bg-surface-3 text-muted-foreground">
        <SearchX className="size-5" aria-hidden="true" />
      </span>
      <h1 className="m-0 text-h1">Page not found</h1>
      <p className="m-0 text-body text-muted-foreground">The address may be wrong, or the page has moved.</p>
      <Button asChild className="mt-3 max-sm:min-h-11">
        <Link to={signedIn ? '/dashboard' : '/login'}>{signedIn ? 'Go to home' : 'Go to sign in'}</Link>
      </Button>
    </section>
  )
}
