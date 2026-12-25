import api, { sessionCoordinator, getApiStatus } from '@/services/api'
import { endServerSession, signOut } from '@/services/sign-out'
import type { AuthResponse, MfaChallenge } from '@/types/auth'

export type LoginInput = {
  email: string
  password: string
}

export type SetupInput = {
  setupSecret: string
  displayName: string
  jobTitle: string
  email: string
  restart?: boolean
  timezone?: string
}

/** Signs in, or answers with the code step when the account has an authenticator. */
export async function login(input: LoginInput) {
  return sessionCoordinator.login(async () =>
    (await api.post<AuthResponse | MfaChallenge>('/auth/login', input)).data,
    endServerSession,
  )
}

export async function completeMfaLogin(challenge: string, code: string) {
  return (await sessionCoordinator.login(async () =>
    (await api.post<AuthResponse>('/auth/login/mfa', { challenge, code })).data,
    endServerSession,
  )) as AuthResponse
}

export async function setupInitialAdmin(input: SetupInput) {
  const { data } = await api.post<{ message: string; delivery: 'SENT' | 'FAILED' }>('/auth/setup', input)
  return data
}

export async function getSetupStatus() {
  const { data } = await api.get<{ available: boolean }>('/auth/setup/status')
  return data
}

export const logout = signOut

export async function changePassword(currentPassword: string, newPassword: string) {
  await sessionCoordinator.changePassword(
    () => api.post('/auth/password', { currentPassword, newPassword }),
    (error) => getApiStatus(error) === 401,
  )
}

/**
 * Activation and reset links act on the link's account, not on whoever is
 * signed in in this browser (QA M2). Only this tab forgets its session, so
 * "Sign in" leads to the sign-in form; other tabs are not told to sign out.
 * The server signs out every session of the link's account, so a tab signed
 * in as that account finds out on its next request.
 */
export async function accountLinkUsable(action: 'activate' | 'reset-password', token: string, signal?: AbortSignal) {
  return (await api.post<{ usable: boolean }>('/auth/link-check', { action, token }, { signal })).data.usable
}

export async function completeAccountAction(action: 'activate' | 'reset-password', token: string, newPassword: string) {
  const result = (await api.post<{ message: string }>(`/auth/${action}`, { token, newPassword })).data
  sessionCoordinator.forget()
  return result
}
