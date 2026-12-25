/**
 * The rule for a request's description, the same as the server's
 * CreateTicketDto: at least one letter or digit, at most 4000 characters.
 * Used by the ticket form and the assistant's draft card.
 */
export const DESCRIPTION_MAX = 4000
/** The character counter shows from here on. */
export const DESCRIPTION_COUNTER_FROM = 3600

const HAS_TEXT = /[\p{L}\p{N}]/u

/** What is wrong with a description, or null when it is fine. */
export function descriptionProblem(value: string): string | null {
  const text = value.trim()
  if (!text) return 'Describe the issue.'
  if (text.length > DESCRIPTION_MAX)
    return `Use no more than ${DESCRIPTION_MAX} characters.`
  if (!HAS_TEXT.test(text))
    return 'Describe the issue in words: add at least one letter or digit.'
  return null
}

/** "3850/4000 characters" once the description nears the limit, else null. */
export function descriptionCount(value: string): string | null {
  return value.length >= DESCRIPTION_COUNTER_FROM
    ? `${value.length}/${DESCRIPTION_MAX} characters`
    : null
}
