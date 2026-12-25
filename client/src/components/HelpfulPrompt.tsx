import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { toast } from 'sonner'
import { getApiErrorMessage } from '@/services/api'
import { sendHelpFeedback } from '@/services/help.service'
import { Button } from '@/components/ui/button'

export function HelpfulPrompt({
  articleId,
  articleTitle,
  initial,
  fromSuggestion = false,
}: {
  articleId: number
  articleTitle: string
  initial: boolean | null
  fromSuggestion?: boolean
}) {
  const [answer, setAnswer] = useState(initial)
  const [busy, setBusy] = useState(false)
  const vote = async (helpful: boolean) => {
    if (busy) return
    setBusy(true)
    try {
      await sendHelpFeedback(articleId, helpful, fromSuggestion)
      setAnswer(helpful)
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Your answer could not be saved'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="helpful-prompt mt-8 border-t border-border pt-6">
      {answer === null ? (
        <div role="group" aria-label="Was this helpful?" className="flex flex-wrap items-center gap-3">
          <span className="text-body font-medium text-foreground">Was this helpful?</span>
          <div className="flex gap-2">
            <Button variant="secondary" type="button" disabled={busy} onClick={() => void vote(true)}>
              <ThumbsUp aria-hidden="true" /> Yes
            </Button>
            <Button variant="secondary" type="button" disabled={busy} onClick={() => void vote(false)}>
              <ThumbsDown aria-hidden="true" /> No
            </Button>
          </div>
        </div>
      ) : answer ? (
        <p role="status" className="m-0 text-body text-muted-foreground">
          Thanks for the feedback.
        </p>
      ) : (
        <div role="status" className="flex flex-wrap items-center gap-3">
          <p className="m-0 text-body text-muted-foreground">
            Thanks for the feedback. Support can still help with this.
          </p>
          <Button asChild variant="secondary">
            <Link to={`/tickets/new?title=${encodeURIComponent(`Help needed: ${articleTitle}`.slice(0, 200))}`}>
              Raise a request
            </Link>
          </Button>
        </div>
      )}
    </div>
  )
}
