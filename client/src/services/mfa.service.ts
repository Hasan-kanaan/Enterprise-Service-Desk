import api from '@/services/api'

/** Six digits from an authenticator app. */
export const validCode = (code: string) => /^\d{6}$/.test(code)

export type MfaStatus = {
  enabled: boolean
  required: boolean
  confirmedAt: string | null
  recoveryCodesLeft: number
  lockedUntil: string | null
}

export type EmailCodeStatus = 'sent' | 'already-sent' | 'failed'

export type MfaSetup = { secret: string; uri: string; expiresAt: string; emailCode?: EmailCodeStatus }

export async function getMfaStatus() {
  return (await api.get<MfaStatus>('/auth/mfa')).data
}

/** Starts setup; replacing an authenticator needs a code from the current one. */
export async function startMfaSetup(code?: string) {
  return (await api.post<MfaSetup>('/auth/mfa/setup', code ? { code } : {})).data
}

export async function confirmMfaSetup(code: string, setupCode?: string) {
  return (
    await api.post<{ enabled: true; recoveryCodes?: string[] }>('/auth/mfa/setup/confirm', {
      code,
      ...(setupCode ? { setupCode: setupCode.trim() } : {}),
    })
  ).data
}

export async function resendSetupEmailCode() {
  return (await api.post<{ emailCode: EmailCodeStatus }>('/auth/mfa/setup/email-code', {})).data
}

export type MfaOptionalRole = 'MANAGER' | 'AGENT' | 'EMPLOYEE'

export async function getMfaRequirementImpact(scope: { userId: number } | { role: MfaOptionalRole }) {
  return (await api.get<{ people: number }>('/auth/mfa/requirement-impact', { params: scope })).data
}

export async function newRecoveryCodes(code: string) {
  return (await api.post<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes', { code })).data
}

export async function disableMfa(code: string) {
  await api.post('/auth/mfa/disable', { code })
}

export async function resetUserMfa(userId: number, reason: string, code: string) {
  await api.post(`/users/${userId}/mfa/reset`, { reason, code })
}

export async function setUserMfaRequired(userId: number, required: boolean) {
  return (await api.patch<{ mfaRequired: boolean; signedOut: number }>(`/users/${userId}/mfa-required`, { required })).data
}

/** Super admin only: makes this admin the super admin; you become an admin. */
export async function transferOwnership(userId: number, password: string, code: string) {
  return (
    await api.post<{ message: string }>(`/users/${userId}/transfer-ownership`, {
      password,
      code: code.replace(/\s/g, ''),
    })
  ).data
}
