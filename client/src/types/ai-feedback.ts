export type AiFeedbackReason = 'WRONG' | 'NOT_ANSWERED' | 'OUT_OF_DATE' | 'OTHER'
export type AiFeedback = { helpful: boolean; reason: AiFeedbackReason | null }
export const aiFeedbackReasons: readonly (readonly [AiFeedbackReason, string])[] = [
  ['WRONG', 'Wrong'],
  ['NOT_ANSWERED', 'Didn’t answer my question'],
  ['OUT_OF_DATE', 'Out of date'],
  ['OTHER', 'Something else'],
]
