import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import type { AuthResponse } from '@/types/auth'
import { SessionCoordinator, type Ending } from './session-coordinator'
import { leaveForMaintenance } from '@/lib/maintenance'
import { startsWithPropertyName, validationMessage } from '@/lib/validation-messages'

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:8000',
  withCredentials: true,
  timeout: 15000,
  headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'service-desk' },
})
type SessionRequestConfig = InternalAxiosRequestConfig & {
  _retry?: boolean
  _sessionRevision?: string
}

let accessToken: string | null = null
let refreshRequest: Promise<AuthResponse | null> | null = null
let sessionListener: (session: AuthResponse | null, ending?: Ending) => void = () => {}
export function onSessionChange(listener: typeof sessionListener) {
  sessionListener = listener
}
export function setAccessToken(token: string | null) {
  if (accessToken !== token) {
    accessToken = token
  }
}
export function getAccessToken() {
  return accessToken
}
export function clearSession() {
  sessionCoordinator.forget()
}
export function getApiErrorMessage(error: unknown, fallback: string) {
  if (error instanceof AxiosError) {
    const message = error.response?.data?.message
    if (Array.isArray(message)) return validationMessage(message)
    // A 429 shows the server's own reason ("once a day", "too many sign-in
    // attempts"); the generic text is only for a 429 that gives none.
    if (typeof message === 'string' && message.trim())
      return startsWithPropertyName(message) ? validationMessage([message]) : message
    if (error.response?.status === 429) return 'Too many requests. Please wait and try again.'
  }
  return fallback
}
export function getApiStatus(error: unknown) {
  return axios.isAxiosError(error) ? error.response?.status : undefined
}

export function isServerUnreachable(error: unknown) {
  return axios.isAxiosError(error) && !error.response && error.code !== 'ERR_CANCELED'
}
export function getRetryAfterMs(error: unknown) {
  if (!axios.isAxiosError(error)) return 0
  const seconds = Number(error.response?.headers['retry-after'])
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0
}

export const sessionCoordinator = new SessionCoordinator((session, ending) => {
  setAccessToken(session?.accessToken ?? null)
  sessionListener(session, ending)
})
if (import.meta.hot) import.meta.hot.dispose(() => sessionCoordinator.dispose())

export function refreshSession(): Promise<AuthResponse | null> {
  if (refreshRequest) return refreshRequest
  refreshRequest = sessionCoordinator
    .refresh(
      async () => (await api.post<AuthResponse>('/auth/refresh')).data,
      (error) => [401, 403].includes(getApiStatus(error) ?? 0),
    )
    .finally(() => {
      refreshRequest = null
    })
  return refreshRequest
}
api.interceptors.request.use((config: SessionRequestConfig) => {
  sessionCoordinator.sync()
  config._sessionRevision = sessionCoordinator.revisionId()
  config.headers.delete('Authorization')
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`
  return config
})
api.interceptors.response.use(
  (response) => {
    if (
      response.config.method !== 'get' &&
      (response.config.url?.startsWith('/tickets') ||
        /^\/assistant\/drafts\/[^/]+\/confirm$/.test(response.config.url ?? ''))
    )
      window.dispatchEvent(new Event('service-desk:mutation'))
    if (response.config.method !== 'get' && response.config.url?.startsWith('/approvals'))
      window.dispatchEvent(new Event('service-desk:approval'))
    return response
  },
  async (error: AxiosError) => {
    if (error.response?.headers['x-maintenance']) leaveForMaintenance()
    const original = error.config as SessionRequestConfig | undefined
    if (
      error.response?.status !== 401 ||
      !original ||
      [
        '/auth/login',
        '/auth/login/mfa',
        '/auth/refresh',
        '/auth/logout',
        '/auth/setup',
        '/auth/setup/status',
        '/auth/password',
        '/auth/activate',
        '/auth/link-check',
        '/auth/reset-password',
        '/auth/forgot-password',
        '/auth/resend-activation',
      ].includes(original.url ?? '')
    )
      throw error
    if (!accessToken) throw error
    if (original._retry) {
      await sessionCoordinator.invalidate(original._sessionRevision)
      throw error
    }
    original._retry = true
    if (
      accessToken &&
      original.headers.Authorization !== `Bearer ${accessToken}`
    ) {
      original.headers.Authorization = `Bearer ${accessToken}`
      return api(original)
    }
    const session = await refreshSession()
    if (!session) throw error
    original.headers.Authorization = `Bearer ${session.accessToken}`
    return api(original)
  },
)
export default api
