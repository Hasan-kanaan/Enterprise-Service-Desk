import { useEffect, useRef, useState } from 'react'

type State<T> = {
  seed: T | undefined
  data?: T
  loading: boolean
  error?: unknown
  /** Older pages were loaded on top of the seed. */
  extended?: boolean
  resetKey?: unknown
}

export function useOlderPages<T>(
  seed: T | undefined,
  merge: (current: T, older: T) => T,
  /**
   * Optional: combines a fresh first page (a reload or a live update) with the
   * pages already open, so the list does not collapse back to one page.
   */
  keep?: (fresh: T, open: T) => T,
  /** When this changes (an explicit reload), paging starts over. */
  resetKey?: unknown,
) {
  const [state, setState] = useState<State<T>>({
    seed,
    data: seed,
    loading: false,
    resetKey,
  })
  const revision = useRef(0)
  const latestSeed = useRef(seed)
  useEffect(() => {
    latestSeed.current = seed
  }, [seed])
  const rebase = (previous: State<T>): State<T> =>
    previous.seed === seed
      ? previous
      : keep &&
          previous.extended &&
          previous.data &&
          seed &&
          previous.resetKey === resetKey
        ? {
            seed,
            data: keep(seed, previous.data),
            loading: false,
            extended: true,
            resetKey,
          }
        : { seed, data: seed, loading: false, resetKey }
  const active = rebase(state)
  const update = (change: (data: T) => T) => {
    revision.current++
    setState((previous) => {
      const base = rebase(previous)
      return { ...base, data: change(base.data ?? seed!), loading: false, error: undefined }
    })
  }
  const load = async (fetch: () => Promise<T>) => {
    if (!active.data || active.loading) return
    const version = ++revision.current
    setState({ ...active, loading: true, error: undefined })
    try {
      const older = await fetch()
      // A reload or live update replaced the first page meanwhile: this
      // older page was fetched against data no longer shown, so drop it.
      if (latestSeed.current !== seed) {
        if (version === revision.current)
          setState((previous) => ({ ...previous, loading: false }))
        return
      }
      if (version === revision.current)
        setState((previous) =>
          previous.seed === seed && previous.data
            ? {
                seed,
                data: merge(previous.data, older),
                loading: false,
                extended: true,
                resetKey,
              }
            : previous,
        )
    } catch (error) {
      if (version === revision.current)
        setState((previous) =>
          previous.seed === seed
            ? { ...previous, loading: false, error }
            : previous,
        )
    }
  }
  return { ...active, load, update }
}

export function uniqueById<T extends { id: number }>(items: T[]) {
  return [...new Map(items.map((item) => [item.id, item])).values()]
}
