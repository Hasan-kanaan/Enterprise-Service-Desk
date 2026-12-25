import { useFeature } from '@/hooks/useFeature'
import { AdminDisabled } from '@/components/AdminDisabled'
import { useCallback, useState } from 'react'
import { LoaderCircle, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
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
import { rateKnowledgeSuggestion } from '@/services/ai-feedback.service'
import { AiFeedbackButtons } from './AiFeedbackButtons'
import { ErrorState } from './TicketUI'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Notice } from './patterns/Notice'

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
      return getApiErrorMessage(failure, 'AI generation limit reached. Please try again later.')
    case 403:
      return getApiErrorMessage(failure, 'You can’t use AI suggestions on this ticket.')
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

  const button = canGenerate && (
    <AdminDisabled off={!enabled}>
      <Button variant="secondary" size="sm" disabled={!enabled || busy || resource.loading} onClick={() => void generate()}>
        {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
        {busy ? 'Working on it…' : suggestion ? 'New suggestion' : 'Get suggestion'}
      </Button>
    </AdminDisabled>
  )
  return (
    <Card
      role="region"
      aria-labelledby="knowledge-suggestion-title"
      aria-busy={busy || resource.loading}
      className="knowledge-suggestion min-w-0 gap-4 px-6 py-4 max-sm:px-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="grid min-w-0 flex-1 basis-60 gap-0.5">
          <h2 id="knowledge-suggestion-title" className="m-0 text-h2">AI suggestion</h2>
          {!suggestion && (
            <p className="m-0 text-small text-muted-foreground" role={resource.loading ? 'status' : undefined}>
              {resource.loading
                ? 'Loading…'
                : !enabled
                  ? 'Switched off by an administrator.'
                  : canGenerate
                    ? 'Looks for an answer in the company documents.'
                    : 'No suggestion was made for this ticket.'}
            </p>
          )}
        </div>
        {button}
      </div>
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      {!!resource.error && !suggestion && <ErrorState error={resource.error} onRetry={resource.reload} />}
      {suggestion && <SuggestionBody suggestion={suggestion} />}
      {suggestion && enabled && (
        <AiFeedbackButtons
          key={suggestion.id}
          label="Rate this suggestion"
          className="-mt-2"
          value={suggestion.myFeedback}
          save={(vote) => rateKnowledgeSuggestion(ticketId, suggestion.id, vote)}
          onSaved={(myFeedback) => setGenerated({ ...suggestion, myFeedback })}
        />
      )}
    </Card>
  )
}

const basisTone: Record<KnowledgeSuggestionBasis, 'success' | 'info' | 'warning'> = {
  KNOWLEDGE: 'success',
  MIXED: 'info',
  GENERAL: 'warning',
}

function SuggestionBody({ suggestion }: { suggestion: KnowledgeSuggestion }) {
  return (
    <div className="grid min-w-0 gap-4 border-t border-border pt-4">
      <Badge tone={basisTone[suggestion.basis]} className="whitespace-normal">{BASIS_LABELS[suggestion.basis]}</Badge>
      <p className="m-0 text-body [overflow-wrap:anywhere]">{suggestion.summary}</p>
      <ol className="knowledge-points m-0 grid list-decimal gap-3 pl-5 text-body">
        {suggestion.points.map((point, index) => (
          <li key={index} className="pl-1 [overflow-wrap:anywhere]">
            {point.text}{' '}
            {point.sources.length > 0 ? (
              <span className="whitespace-nowrap">
                {point.sources.map((number) => (
                  <a
                    key={number}
                    href={`#knowledge-source-${suggestion.id}-${number}`}
                    aria-label={`Source ${number}`}
                    className="mr-1 inline-flex size-5 items-center justify-center rounded-full bg-primary-soft text-caption text-primary no-underline hover:underline"
                  >
                    {number}
                  </a>
                ))}
              </span>
            ) : (
              <span className="block text-caption text-muted-foreground">General advice, not from company documents</span>
            )}
          </li>
        ))}
      </ol>
      {suggestion.citations.length > 0 && (
        <div className="grid gap-2">
          <h3 className="m-0 text-label">Sources</h3>
          <ol className="m-0 grid list-none gap-1 p-0">
            {suggestion.citations.map((citation) => (
              <li key={citation.number} id={`knowledge-source-${suggestion.id}-${citation.number}`} className="scroll-mt-20 rounded-md target:bg-primary-soft">
                <details>
                  <summary className="cursor-pointer rounded-md px-2 py-1.5 text-small [overflow-wrap:anywhere]">
                    <span className="mr-1 text-muted-foreground tabular-nums">{citation.number}.</span>
                    {citation.helpArticleId != null && 'Help article: '}
                    <strong className="font-medium">{citation.documentTitle}</strong>
                    {citation.sectionPath.length > 0 && ` / ${citation.sectionPath.join(' / ')}`}
                    {pagesLabel(citation) && ` (${pagesLabel(citation)})`}
                  </summary>
                  <blockquote className="mx-2 my-2 rounded-md bg-surface-2 px-3 py-2.5 text-small whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {citation.excerpt}
                  </blockquote>
                  {citation.helpArticleId != null && (
                    <Link className="mx-2 mb-2 block text-small" to={`/help/${citation.helpArticleId}`} target="_blank" rel="noopener">
                      Open the article. You can share this link with the requester.
                    </Link>
                  )}
                </details>
              </li>
            ))}
          </ol>
        </div>
      )}
      <p className="m-0 text-caption text-muted-foreground">
        AI-generated. Check it before acting. {formatDate(suggestion.createdAt, true)}
        {suggestion.requestedBy ? `, asked by ${suggestion.requestedBy.displayName}` : ''}
      </p>
    </div>
  )
}
