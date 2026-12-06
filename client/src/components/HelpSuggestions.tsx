import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen } from 'lucide-react'
import {
  HELP_SUGGESTION_MIN_CHARS,
  normalizeSuggestionText,
  suggestHelpArticles,
  type HelpSuggestion,
} from '@/services/help.service'
import '@/help.css'

/** Wait this long after typing stops before searching. */
export const SUGGESTION_PAUSE_MS = 1000

/** "Articles that might help" while an employee describes a new ticket. */
export function HelpSuggestions({ text }: { text: string }) {
  const [articles, setArticles] = useState<HelpSuggestion[]>([])
  const normalized = normalizeSuggestionText(text)
  const longEnough = normalized.length >= HELP_SUGGESTION_MIN_CHARS
  useEffect(() => {
    if (!longEnough) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      suggestHelpArticles(normalized, controller.signal)
        .then((result) => setArticles(result.articles))
        // Suggestions are a convenience; a failure just shows none.
        .catch(() => undefined)
    }, SUGGESTION_PAUSE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [normalized, longEnough])
  if (!longEnough || articles.length === 0) return null
  return (
    <aside className="help-suggestions" aria-labelledby="help-suggestions-title">
      <h3 id="help-suggestions-title">
        <BookOpen size={16} aria-hidden="true" /> Articles that might help
      </h3>
      <p className="small muted">
        These open in a new tab, so your ticket draft stays here.
      </p>
      <ul>
        {articles.map((article) => (
          <li key={article.id}>
            <Link to={`/help/${article.id}?from=suggestion`} target="_blank" rel="noopener">
              {article.title}
            </Link>
            {article.excerpt && <p className="small muted">{article.excerpt}</p>}
          </li>
        ))}
      </ul>
    </aside>
  )
}
