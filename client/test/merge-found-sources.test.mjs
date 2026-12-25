import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeFoundSources } from '../src/lib/merge-found-sources.ts'

const search = (id, articles, documents) => ({
  id,
  role: 'TOOL',
  content: '',
  toolResult: { kind: 'articles', articles: articles.map((n) => ({ id: n, title: `Article ${n}` })), ...(documents && { documents: documents.map((n) => ({ id: n, title: `Document ${n}` })) }) },
})
const ids = (items) => items.map((item) => item.id)

test('several searches for one answer become one list, each source once', () => {
  const tickets = { id: 'c', role: 'TOOL', content: '', toolResult: { kind: 'tickets', tickets: [] } }
  const result = mergeFoundSources([search('a', [1, 2], [7]), tickets, search('b', [2, 3]), search('d', [1], [7, 8])])
  assert.deepEqual(ids(result), ['a', 'c'])
  assert.deepEqual(ids(result[0].toolResult.articles), [1, 2, 3])
  assert.deepEqual(ids(result[0].toolResult.documents), [7, 8])
})

test('an empty search next to a good one leaves only the good list', () => {
  const [only, ...rest] = mergeFoundSources([search('a', []), search('b', [4])])
  assert.deepEqual(rest, [])
  assert.deepEqual(ids(only.toolResult.articles), [4])
})

test('damaged saved results do not break the list', () => {
  const damaged = { id: 'a', role: 'TOOL', content: '', toolResult: { kind: 'articles', articles: 'x', documents: [null] } }
  assert.deepEqual(ids(mergeFoundSources([damaged, search('b', [4])])[0].toolResult.articles), [4])
})

test('one search stays as it is', () => {
  const messages = [search('a', [1], [7])]
  assert.equal(mergeFoundSources(messages), messages)
})
