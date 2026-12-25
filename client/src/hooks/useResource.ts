import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useRevalidation } from './useRevalidation'

/**
 * Loads data for a component. `refreshKey` reloads visibly (the page shows
 * "Refreshing…"); `liveKey` refetches silently in place, for live updates
 * that must not interrupt someone typing.
 */
export function useResource<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  refreshKey = 0,
  liveKey = 0,
) {
  const refreshVersion = useRef(0)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{
    loader: typeof loader
    attempt: number
    refreshKey: number
    data?: T
    error?: unknown
    loading: boolean
  }>({ loader, attempt, refreshKey, loading: true })
  useEffect(() => {
    const controller = new AbortController()
    loader(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted)
          setState({ loader, attempt, refreshKey, data, loading: false })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState({ loader, attempt, refreshKey, error, loading: false })
      })
    return () => controller.abort()
  }, [loader, attempt, refreshKey])
  const reload = useCallback(() => setAttempt((value) => value + 1), [])
  useRevalidation(reload, state.loading || state.attempt !== attempt)
  const refresh = async () => {
    const version = ++refreshVersion.current
    const controller = new AbortController()
    try {
      const data = await loader(controller.signal)
      setState((previous) =>
        version === refreshVersion.current &&
        previous.loader === loader &&
        previous.attempt === attempt &&
        previous.refreshKey === refreshKey
          ? { ...previous, data, error: undefined }
          : previous,
      )
    } catch {
      if (version === refreshVersion.current) reload()
    }
  }
  const liveRefresh = useEffectEvent(() => {
    // A visible load in flight already fetches fresh data.
    if (!state.loading && state.attempt === attempt) void refresh()
  })
  useEffect(() => {
    if (liveKey) liveRefresh()
  }, [liveKey])
  return {
    ...(state.loader === loader &&
    state.attempt === attempt &&
    state.refreshKey === refreshKey
      ? state
      : {
          loading: true,
          data: state.loader === loader ? state.data : undefined,
          error: undefined,
        }),
    reload,
    revision: attempt,
    refresh,
  }
}
