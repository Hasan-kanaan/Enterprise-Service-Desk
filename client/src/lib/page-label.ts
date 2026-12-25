import { useEffect, useSyncExternalStore } from 'react'

/**
 * A page can name what it shows (a team's name) for the layout's breadcrumb,
 * which only knows the id from the URL.
 */
let current: { path: string; text: string } | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useNamePage(path: string, text: string | undefined) {
  useEffect(() => {
    if (!text) return
    current = { path, text }
    emit()
    return () => {
      if (current?.path === path) {
        current = null
        emit()
      }
    }
  }, [path, text])
}

export function usePageName(path: string) {
  return useSyncExternalStore(subscribe, () => (current?.path === path ? current.text : null))
}
