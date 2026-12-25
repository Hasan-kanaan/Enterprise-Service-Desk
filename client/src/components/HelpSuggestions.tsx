import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, BookOpen, LoaderCircle } from 'lucide-react'
import { suggestionsByWords } from '@/lib/keyword-only'
import {
  HELP_SUGGESTION_MIN_CHARS,
  normalizeSuggestionText,
  suggestHelpArticles,
  type HelpSuggestions as Suggestions,
} from '@/services/help.service'

/** Wait this long after typing stops before searching. */
export const SUGGESTION_PAUSE_MS = 1000

/** "Articles that might help" while an employee describes a new ticket. */
export function HelpSuggestions({ text }: { text: string }) {
  const [result, setResult] = useState<Suggestions | null>(null)
  const [searched, setSearched] = useState('')
  const normalized = normalizeSuggestionText(text)
  const longEnough = normalized.length >= HELP_SUGGESTION_MIN_CHARS
  useEffect(() => {
    if (!longEnough) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      suggestHelpArticles(normalized, controller.signal)
        .then(setResult)
        // Suggestions are a convenience; a failure just shows none.
        .catch(() => undefined)
        .finally(() => {
          if (!controller.signal.aborted) setSearched(normalized)
        })
    }, SUGGESTION_PAUSE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [normalized, longEnough])
  const searching = longEnough && searched !== normalized
  const shown = longEnough && result ? result.articles : []
  const reason = longEnough ? result?.keywordOnlyReason : null
  return (
    <aside
      className="help-suggestions overflow-hidden rounded-xl border border-border bg-card"
      aria-labelledby="help-suggestions-title"
    >
      <div className="grid gap-0.5 px-4 pt-4 pb-3">
        <h2 id="help-suggestions-title" className="m-0 flex items-center gap-2 text-h2 text-foreground">
          Might help
          {searching && (
            <LoaderCircle className="help-suggestions-loading size-3.5 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden="true" />
          )}
        </h2>
        <p className="m-0 text-caption text-subtle-foreground">
          Articles matching your description
        </p>
      </div>
      {reason && (
        <p className="m-0 border-t border-border px-4 py-2 text-caption text-muted-foreground">
          {suggestionsByWords}
        </p>
      )}
      {shown.length === 0 ? (
        <p className="m-0 border-t border-border px-4 py-3 text-caption text-muted-foreground">
          Describe the problem and matching help articles show up here.
        </p>
      ) : (
        <ul className="m-0 list-none p-0">
          {shown.map((article) => (
            <li key={article.id} className="border-t border-border">
              <Link
                to={`/help/${article.id}?from=suggestion`}
                target="_blank"
                rel="noopener"
                className="flex min-w-0 items-center gap-2.5 px-4 py-2.5 text-foreground no-underline transition-colors outline-none hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <BookOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-label text-foreground">{article.title}</span>
                  {article.excerpt && (
                    <span className="truncate text-caption text-subtle-foreground">{article.excerpt}</span>
                  )}
                </span>
                <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </aside>
  )
}
