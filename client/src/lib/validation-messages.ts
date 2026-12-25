/**
 * The server's request validation answers with a list of messages. Messages
 * written for people (they start with a capital: "Enter a valid company
 * email") are shown as they are. The library's built-in ones name a code
 * property ("name must be shorter than or equal to 100 characters",
 * "property page should not exist") and are never shown raw: the common ones
 * are reworded, anything else becomes one plain sentence.
 */
export const OUT_OF_STEP =
  'This page sent a request the server did not expect. Reload the page and try again.'
export const INVALID_DETAILS = 'Some of the details are not valid. Check them and try again.'

/** "displayName" → "Display name"; "items.0.name" → "Name". */
function label(property: string) {
  const last = property.split('.').filter((part) => !/^\d+$/.test(part)).at(-1) ?? property
  const words = last.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const rewrites: [RegExp, (property: string, value: string) => string][] = [
  [/^property (\S+) should not exist$/, () => OUT_OF_STEP],
  [/^(\S+) must be shorter than or equal to (\d+) characters$/, (p, n) => `${label(p)} can be at most ${n} characters.`],
  [/^(\S+) must be longer than or equal to (\d+) characters$/, (p, n) => `${label(p)} needs at least ${n} characters.`],
  [/^(\S+) (must be one line .+|can't contain text direction .+|needs at least one letter or digit)$/, (p, rule) => `${label(p)} ${rule}.`],
  [/^(\S+) should not be empty$/, (p) => `${label(p)} is required.`],
  [/^(\S+) must be an email$/, () => 'Enter a valid email address.'],
  [/^(\S+) must not be greater than (\S+)$/, (p, n) => `${label(p)} can be at most ${n}.`],
  [/^(\S+) must not be less than (\S+)$/, (p, n) => `${label(p)} must be at least ${n}.`],
]

function rewrite(message: string): string {
  const text = message.trim()
  for (const [pattern, say] of rewrites) {
    const match = pattern.exec(text)
    if (match) return say(match[1], match[2])
  }
  // Written for people: keep it.
  if (/^[A-Z"'“]/.test(text)) return text
  return INVALID_DETAILS
}

export const startsWithPropertyName = (message: string) => /^[a-z]+(?:[A-Z][a-z]*)+ /.test(message)

export function validationMessage(messages: readonly unknown[]): string {
  const texts = messages.filter((m): m is string => typeof m === 'string' && m.trim() !== '').map(rewrite)
  if (!texts.length) return INVALID_DETAILS
  // A request the page should never have sent says only that.
  if (texts.includes(OUT_OF_STEP)) return OUT_OF_STEP
  return [...new Set(texts)].join(' ')
}
