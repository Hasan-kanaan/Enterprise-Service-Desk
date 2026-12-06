import { useFeature } from '@/hooks/useFeature'
import { AdminDisabled } from '@/components/AdminDisabled'
import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { getApiStatus } from '@/services/api'
import { useResource } from '@/hooks/useResource'
import {
  generateKnowledgeSuggestion,
  getLatestKnowledgeSuggestion,
} from '@/services/knowledge-suggestions.service'
import { formatDate } from '@/types/ticketPresentation'
import type {
  KnowledgeCitation,
  KnowledgeSuggestion,
  KnowledgeSuggestionBasis,
} from '@/types/knowledgeSuggestions'
import { ErrorState } from './TicketUI'

const BASIS_LABELS: Record<KnowledgeSuggestionBasis, string> = {
  KNOWLEDGE: 'Based on company documents',
  MIXED: 'Partly based on company documents',
  GENERAL:
    'General advice: no company documents matched this ticket',
}

function pagesLabel(citation: KnowledgeCitation) {
  if (citation.pageStart === null) return null
  return citation.pageEnd !== null && citation.pageEnd !== citation.pageStart
    ? `Pages ${citation.pageStart}-${citation.pageEnd}`
    : `Page ${citation.pageStart}`
}

function generationError(failure: unknown) {
  switch (getApiStatus(failure)) {
    case 429:
      return 'AI generation limit reached. Please try again later.'
    case 403:
      return "Only the ticket's assigned agent or responsible manager can use AI suggestions."
    case 409:
      return 'AI suggestions are not available for resolved, closed or cancelled tickets.'
    default:
      return 'AI suggestions are temporarily unavailable. You can continue working on this ticket.'
  }
}

export function KnowledgeSuggestionPanel({
  ticketId,
  canGenerate,
}: {
  ticketId: number
  canGenerate: boolean
}) {
  const enabled = useFeature('aiKnowledgeSuggestions')
  const resource = useResource(
    useCallback(
      (signal: AbortSignal) =>
        enabled ? getLatestKnowledgeSuggestion(ticketId, signal) : Promise.resolve(null),
      [ticketId, enabled],
    ),
  )
  const [generated, setGenerated] = useState<KnowledgeSuggestion | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const suggestion = generated ?? resource.data ?? null

  async function generate() {
    setBusy(true)
    setError('')
    try {
      setGenerated(await generateKnowledgeSuggestion(ticketId))
    } catch (failure) {
      setError(generationError(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      className="panel detail-body ai-suggestions knowledge-suggestion"
      aria-labelledby="knowledge-suggestion-title"
      aria-busy={busy || resource.loading}
    >
      <div className="list-heading">
        <h2 id="knowledge-suggestion-title">AI suggestion</h2>
        {canGenerate && (
          <AdminDisabled off={!enabled}>
            <button
              className="button secondary"
              disabled={!enabled || busy || resource.loading}
              onClick={() => void generate()}
            >
              {busy
                ? 'Generating...'
                : suggestion
                  ? 'Generate new suggestion'
                  : 'Get AI suggestion'}
            </button>
          </AdminDisabled>
        )}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {resource.loading && !suggestion ? (
        <p role="status" className="quiet-note">
          Loading saved suggestion...
        </p>
      ) : resource.error && !suggestion ? (
        <ErrorState error={resource.error} onRetry={resource.reload} />
      ) : !suggestion ? (
        <p className="quiet-note">
          {canGenerate
            ? 'Get an answer for this ticket from the published company documents. It uses the title, description, category, tags, regions and departments.'
            : 'No AI suggestion was generated for this ticket.'}
        </p>
      ) : (
        <SuggestionBody suggestion={suggestion} />
      )}
    </section>
  )
}

function SuggestionBody({ suggestion }: { suggestion: KnowledgeSuggestion }) {
  return (
    <>
      <p
        className={`knowledge-basis knowledge-basis-${suggestion.basis.toLowerCase()}`}
      >
        {BASIS_LABELS[suggestion.basis]}
      </p>
      <p>{suggestion.summary}</p>
      <ol className="knowledge-points">
        {suggestion.points.map((point, index) => (
          <li key={index}>
            <p>{point.text}</p>
            {point.sources.length > 0 ? (
              <p className="knowledge-point-sources">
                Source{point.sources.length > 1 ? 's' : ''}:{' '}
                {point.sources.map((number) => (
                  <a
                    key={number}
                    href={`#knowledge-source-${suggestion.id}-${number}`}
                    className="knowledge-source-ref"
                  >
                    [{number}]
                  </a>
                ))}
              </p>
            ) : (
              <p className="knowledge-point-general">
                General advice, not from company documents
              </p>
            )}
          </li>
        ))}
      </ol>
      {suggestion.citations.length > 0 && (
        <div className="knowledge-sources">
          <h3>Sources</h3>
          <ol>
            {suggestion.citations.map((citation) => (
              <li
                key={citation.number}
                id={`knowledge-source-${suggestion.id}-${citation.number}`}
                value={citation.number}
              >
                <details>
                  <summary>
                    {citation.helpArticleId != null && (
                      <span className="small muted">Help article: </span>
                    )}
                    <strong>{citation.documentTitle}</strong>
                    {citation.sectionPath.length > 0 &&
                      ` / ${citation.sectionPath.join(' / ')}`}
                    {pagesLabel(citation) && ` (${pagesLabel(citation)})`}
                  </summary>
                  <blockquote>{citation.excerpt}</blockquote>
                  {citation.helpArticleId != null && (
                    <Link to={`/help/${citation.helpArticleId}`} target="_blank" rel="noopener">
                      Open the article (you can share this link with the requester)
                    </Link>
                  )}
                </details>
              </li>
            ))}
          </ol>
        </div>
      )}
      <p className="quiet-note ai-suggestions-footnote">
        AI-generated. Check it before acting.{' '}
        Generated {formatDate(suggestion.createdAt, true)}
        {suggestion.requestedBy
          ? ` by ${suggestion.requestedBy.displayName}`
          : ''}
        .
      </p>
    </>
  )
}
