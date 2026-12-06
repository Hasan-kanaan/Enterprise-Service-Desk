import { useEffect, useState } from 'react'
import { BookOpen } from 'lucide-react'
import {
  searchPublishedArticles,
  type HelpArticleSummary,
} from '@/services/help.service'

/** Search published help articles and pick one to attach to a reply. */
export function ArticlePicker({
  disabled,
  onPick,
}: {
  disabled?: boolean
  onPick: (article: HelpArticleSummary) => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<HelpArticleSummary[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      searchPublishedArticles(search, controller.signal)
        .then((items) => {
          setResults(items)
          setFailed(false)
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailed(true)
        })
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, search])
  if (!open)
    return (
      <button
        type="button"
        className="text-button"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <BookOpen size={14} aria-hidden="true" /> Attach help article
      </button>
    )
  return (
    <div className="article-picker">
      <label className="field">
        Find a published article
        <input
          aria-label="Search help articles"
          value={search}
          maxLength={120}
          autoFocus
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {failed ? (
        <p className="field-error" role="alert">Could not load articles.</p>
      ) : results === null ? (
        <p className="small muted">Loading articles...</p>
      ) : results.length === 0 ? (
        <p className="small muted">No published articles match.</p>
      ) : (
        <ul className="article-picker-results">
          {results.map((article) => (
            <li key={article.id}>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  onPick(article)
                  setOpen(false)
                  setSearch('')
                }}
              >
                {article.title}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="text-button" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </div>
  )
}
