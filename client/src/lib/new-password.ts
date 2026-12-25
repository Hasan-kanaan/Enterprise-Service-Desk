export const PASSWORDS_DIFFER = 'Both passwords must match.'

export function newPasswordProblem(password: string) {
  if ([...password].length < 8) return 'Use at least 8 characters.'
  if (new TextEncoder().encode(password).length > 72)
    return 'This password is too long. Letters with accents and emoji count more than once.'
  return ''
}
