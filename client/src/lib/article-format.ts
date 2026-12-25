export type FormatKind = 'heading' | 'bold' | 'bullets' | 'numbers' | 'link' | 'table'
export type FormatResult = { text: string; start: number; end: number }

const TABLE = '| Column | Column |\n| --- | --- |\n| Text | Text |'

function onLines(text: string, start: number, end: number, change: (line: string, index: number) => string): FormatResult {
  const from = text.lastIndexOf('\n', start - 1) + 1
  const next = text.indexOf('\n', end)
  const to = next < 0 ? text.length : next
  const changed = text.slice(from, to).split('\n').map(change).join('\n')
  return { text: text.slice(0, from) + changed + text.slice(to), start: from, end: from + changed.length }
}

export function formatArticle(text: string, start: number, end: number, kind: FormatKind): FormatResult {
  const selected = text.slice(start, end)
  const put = (value: string, from: number, length: number): FormatResult => ({
    text: text.slice(0, start) + value + text.slice(end),
    start: start + from,
    end: start + from + length,
  })
  const plain = (line: string) => line.replace(/^(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/, '')
  if (kind === 'heading') return onLines(text, start, end, (line) => (line.startsWith('## ') ? plain(line) : `## ${plain(line)}`))
  if (kind === 'bullets') return onLines(text, start, end, (line) => (line.startsWith('- ') ? plain(line) : `- ${plain(line)}`))
  if (kind === 'numbers')
    return onLines(text, start, end, (line, index) => (/^\d+\. /.test(line) ? plain(line) : `${index + 1}. ${plain(line)}`))
  if (kind === 'bold') {
    if (selected.length > 4 && selected.startsWith('**') && selected.endsWith('**'))
      return put(selected.slice(2, -2), 0, selected.length - 4)
    const words = selected || 'bold text'
    return put(`**${words}**`, 2, words.length)
  }
  if (kind === 'link') {
    const words = selected || 'link text'
    return put(`[${words}](https://)`, words.length + 3, 8)
  }
  const before = end === 0 || text.slice(0, end).endsWith('\n\n') ? '' : text[end - 1] === '\n' ? '\n' : '\n\n'
  const after = end === text.length || text[end] === '\n' ? '' : '\n\n'
  return {
    text: text.slice(0, end) + before + TABLE + after + text.slice(end),
    start: end + before.length + 2,
    end: end + before.length + 8,
  }
}
