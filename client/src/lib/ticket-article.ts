export const ARTICLE_HEADINGS = ['What was the problem?', 'What was the cause?', 'What are the steps?'] as const

export function articleTemplate(resolutionSummary: string) {
  return ARTICLE_HEADINGS.map((heading) => `## ${heading}\n`).join('\n') + (resolutionSummary.trim() ? `\n${resolutionSummary.trim()}\n` : '')
}

export function searchTextOf(title: string, body: string) {
  const words = body
    .split('\n')
    .filter((line) => !/^\s{0,3}#{1,6}\s/.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return `${title.trim()} ${words}`.trim().slice(0, 500)
}
