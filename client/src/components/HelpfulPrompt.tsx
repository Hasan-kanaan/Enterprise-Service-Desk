import { useState } from 'react'
import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { toast } from 'sonner'
import { getApiErrorMessage } from '@/services/api'
import { sendHelpFeedback } from '@/services/help.service'

/** "Was this helpful?" with Yes/No; the answer can be changed later. */
export function HelpfulPrompt({
  articleId,
  initial,
  fromSuggestion = false,
}: {
  articleId: number
  initial: boolean | null
  fromSuggestion?: boolean
}) {
  const [answer, setAnswer] = useState(initial)
  const [busy, setBusy] = useState(false)
  const vote = async (helpful: boolean) => {
    if (busy || helpful === answer) return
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
    <div className="helpful-prompt" role="group" aria-label="Was this helpful?">
      <span>{answer === null ? 'Was this helpful?' : answer ? 'Thanks! Glad it helped.' : 'Thanks for telling us. Support can still help if you create a ticket.'}</span>
      <button type="button" className="button secondary" aria-pressed={answer === true} disabled={busy} onClick={() => void vote(true)}>
        <ThumbsUp size={15} aria-hidden="true" /> Yes
      </button>
      <button type="button" className="button secondary" aria-pressed={answer === false} disabled={busy} onClick={() => void vote(false)}>
        <ThumbsDown size={15} aria-hidden="true" /> No
      </button>
    </div>
  )
}
