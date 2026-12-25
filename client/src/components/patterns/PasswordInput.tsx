import { useState, type ComponentProps } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export function PasswordInput({ className, label, ...props }: Omit<ComponentProps<typeof Input>, 'type'> & { label: string }) {
  const [shown, setShown] = useState(false)
  const Icon = shown ? EyeOff : Eye
  return (
    <span className="relative block">
      <Input {...props} type={shown ? 'text' : 'password'} className={cn('pr-11', className)} />
      <button
        type="button"
        aria-label={`${shown ? 'Hide' : 'Show'} ${label}`}
        onClick={() => setShown(!shown)}
        className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-placeholder outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11"
      >
        <Icon className="size-4" aria-hidden="true" />
      </button>
    </span>
  )
}
