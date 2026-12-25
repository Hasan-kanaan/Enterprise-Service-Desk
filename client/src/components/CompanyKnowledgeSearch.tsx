import { FileText, LoaderCircle, Search } from 'lucide-react'
import { EmptyState } from './patterns/EmptyState'
import { useEffect, useRef, useState } from 'react'
import { Notice } from '@/components/patterns/Notice'
import { SearchInput } from '@/components/patterns/SearchInput'
import { TableCard } from '@/components/patterns/TableCard'
import { Button } from '@/components/ui/button'
import { keywordOnlyNotice } from '@/lib/keyword-only'
import { plainExcerpt } from '@/lib/plain-excerpt'
import { getApiErrorMessage } from '@/services/api'
import {
  searchCompanyKnowledge,
  type CompanyKnowledgeSearchResponse,
} from '@/services/company-knowledge.service'

export function CompanyKnowledgeSearch() {
  const [query, setQuery] = useState('')
  const [response, setResponse] = useState<CompanyKnowledgeSearchResponse | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  const search = async () => {
    const text = query.trim()
    request.current?.abort()
    if (!text) {
      setResponse(null)
      setError('')
      setBusy(false)
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      const found = await searchCompanyKnowledge(text, controller.signal)
      if (!controller.signal.aborted) setResponse(found)
    } catch (failure) {
      if (controller.signal.aborted) return
      setResponse(null)
      setError(getApiErrorMessage(failure, 'The search failed. Please try again.'))
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return (
    <TableCard role="region" aria-labelledby="knowledge-search-title" aria-busy={busy}>
      <div className="grid gap-3 px-6 py-4 max-sm:px-4">
        <div className="grid gap-0.5">
          <h2 id="knowledge-search-title" className="m-0 text-h2">Search inside documents</h2>
          <p className="m-0 text-caption text-muted-foreground">Finds passages in published documents.</p>
        </div>
        <form
          role="search"
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void search()
          }}
        >
          <SearchInput
            wrapperClassName="min-w-0 flex-1"
            aria-label="Search inside documents"
            placeholder="Ask or type words"
            value={query}
            maxLength={500}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button type="submit" variant="secondary" disabled={busy}>
            {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            {busy ? 'Searching…' : 'Search'}
          </Button>
        </form>
      </div>
      <div role="status">
        {response?.keywordOnlyReason && (
          <div className="border-t border-border px-6 py-3 max-sm:px-4">
            <Notice>{keywordOnlyNotice(response.keywordOnlyReason)}</Notice>
          </div>
        )}
        {response && response.results.length === 0 && (
          <div className="border-t border-border">
            <EmptyState icon={Search} titleAs="p" title="Nothing found" description="Try other words." className="py-10" />
          </div>
        )}
      </div>
      {error && (
        <div className="border-t border-border px-6 py-4 max-sm:px-4">
          <Notice tone="danger" role="alert" action={<Button variant="secondary" size="sm" onClick={() => void search()}>Try again</Button>}>{error}</Notice>
        </div>
      )}
      {response && response.results.length > 0 && (
        <ol aria-label="Search results" className="m-0 list-none p-0">
          {response.results.map((result) => (
            <li key={result.chunkId} className="grid grid-cols-[16px_minmax(0,1fr)] gap-x-2.5 gap-y-1 border-t border-border px-6 py-3 max-sm:px-4">
              <FileText className="mt-0.5 size-4 text-muted-foreground" aria-hidden="true" />
              <span className="flex flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
                <span className="text-label text-foreground">{result.documentTitle}</span>
                {result.sectionPath.length > 0 && (
                  <span className="text-caption text-muted-foreground">{result.sectionPath.join(' › ')}</span>
                )}
              </span>
              <span className="col-start-2 text-small text-muted-foreground [overflow-wrap:anywhere]">
                <MatchedText text={plainExcerpt(result.text, response.query)} query={response.query} />
              </span>
            </li>
          ))}
        </ol>
      )}
    </TableCard>
  )
}

function MatchedText({ text, query }: { text: string; query: string }) {
  const words = query.match(/[\p{L}\p{N}]{3,}/gu)
  if (!words) return text
  const matcher = new RegExp(`(${words.join('|')})`, 'giu')
  return text.split(matcher).map((part, index) =>
    index % 2 ? <mark key={index} className="rounded-sm bg-warning-soft px-0.5 text-foreground">{part}</mark> : part,
  )
}
