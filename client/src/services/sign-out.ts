import { toast } from 'sonner'
import api, { getApiStatus, getRetryAfterMs, sessionCoordinator } from '@/services/api'

export type SignOutProblem = 'unreachable' | 'server'

const delays = [2000, 5000, 10000, 20000, 30000]
const listeners = new Set<() => void>()
let problem: SignOutProblem | null = null
let current: Promise<void> | null = null
let lastAttempt = 0

export const getSignOutProblem = () => problem
export function onSignOutProblem(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
function setProblem(next: SignOutProblem | null) {
  if (problem === next) return
  problem = next
  listeners.forEach((listener) => listener())
}

const alreadySignedOut = (error: unknown) =>
  [400, 401].includes(getApiStatus(error) ?? 0)

async function requestSignOut() {
  try {
    await api.post('/auth/logout', undefined, { timeout: 10000 })
  } catch (error) {
    if (!alreadySignedOut(error)) throw error
  }
}

export async function endServerSession() {
  try {
    await requestSignOut()
    return true
  } catch (error) {
    if (getApiStatus(error) === undefined) throw error
    return false
  }
}

function attempt(options: { wait: boolean; claim?: boolean }) {
  current ??= (async () => {
    lastAttempt = Date.now()
    try {
      const result = await sessionCoordinator.finishLeaving(requestSignOut, {
        ...options,
        retryAfterMs: getRetryAfterMs,
      })
      if (result === 'busy') return
      setProblem(null)
      if (result === 'done' && !sessionCoordinator.quiet)
        toast.success('You have been signed out')
    } catch (error) {
      setProblem(getApiStatus(error) === undefined ? 'unreachable' : 'server')
    }
  })().finally(() => {
    current = null
  })
  return current
}

export function signOut() {
  setProblem(null)
  sessionCoordinator.leave()
  return attempt({ wait: true, claim: true })
}

export const finishSignOut = () => attempt({ wait: true })

export function startSignOutRetries() {
  if (!current) setProblem(null)
  let step = 0
  let stopped = false
  let timer: number | undefined
  const schedule = () => {
    const delay = delays[Math.min(step++, delays.length - 1)]
    timer = window.setTimeout(() => {
      void attempt({ wait: false }).then(() => {
        if (!stopped) schedule()
      })
    }, Math.max(delay, sessionCoordinator.waitUntil() - Date.now()))
  }
  const now = () => {
    if (document.visibilityState === 'hidden') return
    if (Date.now() - lastAttempt < 1000) return
    void attempt({ wait: false })
  }
  window.addEventListener('online', now)
  window.addEventListener('focus', now)
  document.addEventListener('visibilitychange', now)
  schedule()
  return () => {
    stopped = true
    window.clearTimeout(timer)
    window.removeEventListener('online', now)
    window.removeEventListener('focus', now)
    document.removeEventListener('visibilitychange', now)
  }
}
