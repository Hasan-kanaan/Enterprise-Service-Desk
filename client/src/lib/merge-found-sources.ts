import type { AssistantMessage } from '@/types/assistant'

const onePerId = <T extends { id: number }>(items: T[]) => [...new Map(items.map((item) => [item.id, item])).values()]
const listed = <T,>(items: T[] | undefined) => (Array.isArray(items) ? items.filter((item) => !!item) : [])

export function mergeFoundSources(messages: AssistantMessage[]): AssistantMessage[] {
  const searches = messages.flatMap(({ toolResult }) => (toolResult?.kind === 'articles' ? [toolResult] : []))
  if (searches.length < 2) return messages
  const merged = {
    kind: 'articles' as const,
    articles: onePerId(searches.flatMap((search) => listed(search.articles))),
    documents: onePerId(searches.flatMap((search) => listed(search.documents))),
  }
  const first = messages.findIndex(({ toolResult }) => toolResult?.kind === 'articles')
  return messages.flatMap((message, index) => {
    if (message.toolResult?.kind !== 'articles') return [message]
    return index === first ? [{ ...message, toolResult: merged }] : []
  })
}
