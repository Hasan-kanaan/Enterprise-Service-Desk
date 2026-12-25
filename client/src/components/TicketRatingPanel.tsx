import { useCallback, useState } from 'react'
import { Star } from 'lucide-react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import { getTicketRating, rateTicket } from '@/services/tickets.service'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

const labels = ['', 'Very poor', 'Poor', 'Okay', 'Good', 'Excellent']

export function RatingStars({ score, size = 16 }: { score: number; size?: number }) {
  return (
    <span className="rating-stars inline-flex gap-0.5 align-middle text-placeholder" role="img" aria-label={`${score} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={size} aria-hidden="true" className={cn(n <= score && 'fill-current text-warning')} />
      ))}
    </span>
  )
}

export function TicketRatingPanel({ ticketId, refreshKey = 0, liveKey = 0 }: { ticketId: number; refreshKey?: number; liveKey?: number }) {
  const resource = useResource(
    useCallback((signal: AbortSignal) => getTicketRating(ticketId, signal), [ticketId]),
    refreshKey,
    liveKey,
  )
  const [editing, setEditing] = useState(false)
  const [score, setScore] = useState(0)
  const [hover, setHover] = useState(0)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const data = resource.data
  if (!data || data.visible === false || (!data.canRate && !data.rating)) return null
  const { rating, canRate } = data
  const startEditing = () => {
    setScore(rating?.score ?? 0)
    setComment(rating?.comment ?? '')
    setEditing(true)
  }
  const showForm = canRate && (editing || !rating)
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!score || busy) return
    setBusy(true)
    try {
      await rateTicket(ticketId, score, comment)
      toast.success(rating ? 'Rating updated' : 'Thanks for rating your experience')
      setEditing(false)
      resource.reload()
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Your rating could not be saved'))
      resource.reload()
    } finally {
      setBusy(false)
    }
  }
  const shown = hover || score
  return (
    <section className="rating-panel grid gap-3 border-t border-border pt-4" aria-labelledby="ticket-rating-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="ticket-rating-heading" className="m-0 text-label">{canRate ? 'How was it?' : 'Requester’s rating'}</h3>
        {canRate && rating && !editing && (
          <Button variant="link" type="button" onClick={startEditing}>Edit rating</Button>
        )}
      </div>
      {showForm ? (
        <form onSubmit={submit} className="rating-form grid gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="rating-picker -ml-1.5 flex" role="radiogroup" aria-label="Rating" onMouseLeave={() => setHover(0)}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={score === n}
                  aria-label={`${n} ${n === 1 ? 'star' : 'stars'}: ${labels[n]}`}
                  className={cn(
                    'inline-flex size-10 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-placeholder outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:size-11',
                    n <= shown && 'text-warning [&_svg]:fill-current',
                  )}
                  onMouseEnter={() => setHover(n)}
                  onClick={() => setScore(n)}
                >
                  <Star className="size-6" aria-hidden="true" />
                </button>
              ))}
            </div>
            <span className="text-small text-muted-foreground" aria-hidden="true">{labels[shown]}</span>
          </div>
          {(!!score || !!comment) && (
            <textarea
              aria-label="Review"
              className="min-h-18 w-full rounded-md border border-input bg-surface-2 px-3 py-2 text-body text-foreground outline-none placeholder:text-placeholder focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
              value={comment}
              maxLength={2000}
              rows={3}
              onChange={(event) => setComment(event.target.value)}
              placeholder="Anything to add? Optional."
            />
          )}
          {(!!score || editing) && (
            <div className="flex justify-end gap-2">
              {rating && (
                <Button variant="secondary" type="button" onClick={() => setEditing(false)} disabled={busy}>Cancel</Button>
              )}
              <Button type="submit" disabled={!score || busy}>
                {busy ? 'Saving…' : rating ? 'Update rating' : 'Send rating'}
              </Button>
            </div>
          )}
        </form>
      ) : (
        rating && (
          <div className="rating-summary grid gap-2">
            <div className="flex items-center gap-2 text-small">
              <RatingStars score={rating.score} size={18} />
              <strong className="font-medium">{labels[rating.score]}</strong>
            </div>
            {rating.comment && <p className="m-0 text-small whitespace-pre-wrap [overflow-wrap:anywhere]">{rating.comment}</p>}
          </div>
        )
      )}
    </section>
  )
}
