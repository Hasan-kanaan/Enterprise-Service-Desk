export type KeywordOnlyReason = 'NOT_SET_UP' | 'LIMIT_REACHED' | 'UNAVAILABLE' | 'TURNED_OFF'

const REASONS: Record<KeywordOnlyReason, string> = {
  LIMIT_REACHED: 'the AI search limit is reached for now',
  UNAVAILABLE: "AI search isn't available right now",
  NOT_SET_UP: "AI search isn't set up",
  TURNED_OFF: 'AI search is turned off',
}

export const suggestionsByWords = 'Matching by words only, so some articles may be missing.'

export const keywordOnlyNotice = (reason: KeywordOnlyReason) =>
  `Searching by words only: ${REASONS[reason]}. Some matches may be missing.`
