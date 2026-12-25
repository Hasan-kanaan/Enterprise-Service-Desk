import { useEffect, useState } from 'react'
import { BookOpen } from 'lucide-react'
import { searchPublishedArticles, type PickedArticle } from '@/services/help.service'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SearchInput } from './patterns/SearchInput'

export function ArticlePicker({ disabled, onPick }: { disabled?: boolean; onPick: (article: PickedArticle) => void }) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<PickedArticle[] | null>(null)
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
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" disabled={disabled} aria-label="Attach help article" className="px-2">
          <BookOpen aria-hidden="true" />
          Article
        </Button>
      </PopoverTrigger>
      <PopoverContent className="grid w-[300px] gap-1 p-2" aria-label="Published help articles">
        <SearchInput
          aria-label="Search help articles"
          placeholder="Search published articles"
          value={search}
          maxLength={120}
          onChange={(event) => setSearch(event.target.value)}
        />
        {failed ? (
          <p className="m-0 px-2.5 py-2 text-small text-danger" role="alert">Could not load the articles.</p>
        ) : results === null ? (
          <p className="m-0 px-2.5 py-2 text-small text-muted-foreground" role="status">Loading…</p>
        ) : !results.length ? (
          <p className="m-0 px-2.5 py-2 text-small text-muted-foreground" role="status">No published article matches.</p>
        ) : (
          <ul className="m-0 grid max-h-[min(280px,50svh)] list-none gap-0.5 overflow-y-auto p-0">
            {results.map((article) => (
              <li key={article.id}>
                <button
                  type="button"
                  className="min-h-9 w-full cursor-pointer rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-small text-foreground outline-none [overflow-wrap:anywhere] hover:bg-surface-3 focus-visible:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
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
      </PopoverContent>
    </Popover>
  )
}
