export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'AGENT' | 'EMPLOYEE'

export type AuthUser = {
  passwordChangeRequired?: boolean
  /** Signed in, but must set up two-step sign-in before anything else. */
  mfaSetupRequired?: boolean
  id: number
  displayName: string
  jobTitle?: string | null
  phoneNumber?: string | null
  regionId?: number | null
  email: string
  role: UserRole
}

export type AuthResponse = {
  accessToken: string
  user: AuthUser
  /** Present after signing in with a recovery code. */
  recoveryCodesLeft?: number
}

/** The password was right; a code from the authenticator comes next. */
export type MfaChallenge = {
  mfaRequired: true
  challenge: string
  expiresInSeconds: number
}
