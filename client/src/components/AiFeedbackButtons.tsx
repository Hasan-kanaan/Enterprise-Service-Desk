import { useEffect, useRef, useState } from 'react'
import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { getApiErrorMessage } from '@/services/api'
import { aiFeedbackReasons, type AiFeedback } from '@/types/ai-feedback'

const VOTES = [
  [true, 'Helpful', ThumbsUp],
  [false, 'Not helpful', ThumbsDown],
] as const

export function AiFeedbackButtons({
  label,
  value,
  save,
  onSaved,
  className,
}: {
  label: string
  value: AiFeedback | null
  save: (vote: AiFeedback | null) => Promise<AiFeedback | null>
  onSaved: (vote: AiFeedback | null) => void
  className?: string
}) {
  const busy = useRef(false)
  const [asking, setAsking] = useState(false)
  const reasons = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (asking) reasons.current?.scrollIntoView({ block: 'nearest' })
  }, [asking])
  const vote = async (next: AiFeedback | null) => {
    if (busy.current) return
    busy.current = true
    try {
      onSaved(await save(next))
      setAsking(!!next && !next.helpful && !next.reason)
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Your vote could not be saved'))
    } finally {
      busy.current = false
    }
  }
  const down = value?.helpful === false
  return (
    <div className={cn('grid min-w-0 gap-1', !down && '-mb-2', className)}>
      <div role="group" aria-label={label} className="-ml-3 flex">
        {VOTES.map(([helpful, name, Icon]) => {
          const pressed = value?.helpful === helpful
          return (
            <Button
              key={name}
              type="button"
              variant="ghost"
              size="icon-touch"
              aria-label={name}
              title={name}
              aria-pressed={pressed}
              className={cn(helpful || '-ml-2', pressed && 'text-primary before:bg-primary-soft hover:text-primary hover:before:bg-primary-soft')}
              onClick={() => void vote(pressed ? null : { helpful, reason: null })}
            >
              <Icon aria-hidden="true" />
            </Button>
          )
        })}
      </div>
      {down && (
        <div
          role="group"
          aria-label="What was wrong?"
          ref={reasons}
          className="flex scroll-mb-4 flex-wrap items-center gap-2"
        >
          {aiFeedbackReasons.map(([reason, text]) => {
            const pressed = value.reason === reason
            return (
              <button
                key={reason}
                type="button"
                aria-pressed={pressed}
                onClick={() => void vote({ helpful: false, reason: pressed ? null : reason })}
                className={cn(
                  'inline-flex min-h-8 cursor-pointer items-center rounded-full border border-border bg-transparent px-3 text-caption text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11',
                  pressed && 'border-primary bg-primary-soft text-primary hover:text-primary',
                )}
              >
                {text}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
