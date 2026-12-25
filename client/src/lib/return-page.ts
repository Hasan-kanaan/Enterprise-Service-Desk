const key = 'service-desk:last-user'

export type ReturnPage = { from: string; owner: number | null }

export function rememberPerson(id: number) {
  try {
    sessionStorage.setItem(key, String(id))
  } catch {
    return
  }
}

export function forgetPerson() {
  try {
    sessionStorage.removeItem(key)
  } catch {
    return
  }
}

export function lastPerson() {
  try {
    const id = Number(sessionStorage.getItem(key))
    return Number.isSafeInteger(id) && id > 0 ? id : null
  } catch {
    return null
  }
}

export function returnPath(state: unknown, userId: number) {
  const page = state as Partial<ReturnPage> | null
  if (!page?.from) return '/dashboard'
  return page.owner == null || page.owner === userId ? page.from : '/dashboard'
}
