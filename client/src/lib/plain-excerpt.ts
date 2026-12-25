const LENGTH = 220

export function plainExcerpt(text: string, query: string) {
  const plain = text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*$/gm, ' ')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/[*_`|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (plain.length <= LENGTH) return plain
  const lower = plain.toLowerCase()
  const found = (query.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])
    .map((word) => lower.indexOf(word))
    .filter((index) => index >= 0)
  const first = found.length ? Math.min(...found) : 0
  const start = first < LENGTH / 2 ? 0 : plain.lastIndexOf(' ', first - 40) + 1
  const end = start + LENGTH
  return `${start ? '...' : ''}${plain.slice(start, end).trim()}${end < plain.length ? '...' : ''}`
}
