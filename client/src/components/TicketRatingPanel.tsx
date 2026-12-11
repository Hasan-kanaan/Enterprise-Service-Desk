import { useCallback, useState } from 'react'
import { Star } from 'lucide-react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import { getTicketRating, rateTicket } from '@/services/tickets.service'
import '@/ratings.css'

const labels = ['', 'Very poor', 'Poor', 'Okay', 'Good', 'Excellent']

export function RatingStars({ score, size = 16 }: { score: number; size?: number }) {
  return (
    <span className="rating-stars" role="img" aria-label={`${score} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={size} aria-hidden="true" className={n <= score ? 'filled' : ''} />
      ))}
    </span>
  )
}

/**
 * The requester rates a resolved ticket here (stars and an optional review)
 * and can change it at any time; the primary agent, team lead and
 * responsible manager see it read-only. Renders nothing for anyone else.
 */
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
    <section className="panel rating-panel" aria-labelledby="ticket-rating-heading">
      <div className="list-heading">
        <h2 id="ticket-rating-heading">
          {canRate ? 'Rate your experience' : 'Requester rating'}
        </h2>
        {canRate && rating && !editing && (
          <button type="button" className="text-button" onClick={startEditing}>
            Edit rating
          </button>
        )}
      </div>
      {showForm ? (
        <form onSubmit={submit} className="rating-form">
          <p className="muted">How easy was it to get this handled? Rating is optional.</p>
          <div className="rating-picker" role="radiogroup" aria-label="Rating" onMouseLeave={() => setHover(0)}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={score === n}
                aria-label={`${n} ${n === 1 ? 'star' : 'stars'}: ${labels[n]}`}
                className={n <= shown ? 'filled' : ''}
                onMouseEnter={() => setHover(n)}
                onClick={() => setScore(n)}
              >
                <Star size={28} aria-hidden="true" />
              </button>
            ))}
            <span className="rating-label" aria-hidden="true">{labels[shown]}</span>
          </div>
          <label className="field">
            <span>Review (optional)</span>
            <textarea
              aria-label="Review"
              value={comment}
              maxLength={2000}
              rows={3}
              onChange={(event) => setComment(event.target.value)}
              placeholder="What went well, or what could have been easier?"
            />
          </label>
          <div className="form-actions">
            {rating && (
              <button type="button" className="button secondary" onClick={() => setEditing(false)} disabled={busy}>
                Cancel
              </button>
            )}
            <button type="submit" className="button" disabled={!score || busy}>
              {busy ? 'Saving…' : rating ? 'Update rating' : 'Submit rating'}
            </button>
          </div>
        </form>
      ) : (
        rating && (
          <div className="rating-summary">
            <div>
              <RatingStars score={rating.score} size={20} />
              <strong>{labels[rating.score]}</strong>
            </div>
            {rating.comment ? (
              <p className="rating-comment">{rating.comment}</p>
            ) : (
              <p className="muted">No review left.</p>
            )}
          </div>
        )
      )}
    </section>
  )
}
