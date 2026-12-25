import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import api from '@/services/api'
import { useRevalidation } from './useRevalidation'

/** The server's numbered-page answer (one contract for every paged list). */
export type NumberedPage<T> = {
  items: T[]
  total: number
  page: number
  pageSize: number
  capped?: boolean
}

export const PAGE_SIZE = 20

/**
 * The page number lives in the URL (?page=3), so back, forward and refresh
 * keep it. Page 1 is the bare URL. Anything that is not a whole number from
 * 1 reads as page 1. A screen with two paged lists gives each its own name.
 */
export function usePageParam(name = 'page') {
  const [params, setParams] = useSearchParams()
  const raw = Number(params.get(name) ?? 1)
  const page = Number.isSafeInteger(raw) && raw > 0 ? raw : 1
  const setPage = (value: number, options?: { replace?: boolean }) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (value <= 1) next.delete(name)
        else next.set(name, String(value))
        return next
      },
      { replace: options?.replace },
    )
  return { page, setPage }
}


/**
 * A server list in numbered pages. Changing the filters (`params`) starts
 * over with no rows; changing only the page keeps the current rows on screen
 * until the next page arrives.
 */
export function useNumberedList<T>(
  url: string | null,
  params: Record<string, unknown> = {},
  pageSize = PAGE_SIZE,
  pageName = 'page',
) {
  const { page, setPage } = usePageParam(pageName)
  const listKey = JSON.stringify([url, params, pageSize])
  const key = JSON.stringify([[url, params, pageSize], page])
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{
    key: string
    listKey: string
    attempt: number
    data?: NumberedPage<T>
    error?: unknown
  }>({ key: '', listKey: '', attempt: -1 })
  const loading = state.key !== key || state.attempt !== attempt
  useEffect(() => {
    const controller = new AbortController()
    const [[path, filters, size], number] = JSON.parse(key) as [
      [string | null, Record<string, unknown>, number],
      number,
    ]
    const load = path
      ? api
          .get<NumberedPage<T>>(path, {
            params: { ...filters, page: number, pageSize: size },
            signal: controller.signal,
          })
          .then((response) => response.data)
      : Promise.resolve({ items: [], total: 0, page: number, pageSize: size })
    load
      .then((data) => {
        if (!controller.signal.aborted)
          setState({ key, listKey, attempt, data })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState({ key, listKey, attempt, error })
      })
    return () => controller.abort()
  }, [key, listKey, attempt])
  useRevalidation(() => setAttempt((value) => value + 1), loading)
  const data = state.listKey === listKey ? state.data : undefined
  const last = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  // A page past the end (rows deleted, an old link): go to the last page.
  const pastEnd = !!url && !loading && !!data && page > last
  useEffect(() => {
    if (pastEnd) setPage(last, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pastEnd, last])
  const error = !loading && state.key === key ? state.error : undefined
  return {
    /** The rows on screen: the current page, or the previous one while the next loads. */
    items: error ? [] : (data?.items ?? []),
    total: data?.total ?? 0,
    capped: !!data?.capped,
    page,
    /** The server's page size (it echoes the one asked for). */
    pageSize: data?.pageSize ?? pageSize,
    /** Nothing to show yet for these filters. */
    loading: loading && !data,
    /** A page change or reload is in flight over rows already on screen. */
    refreshing: loading && !!data,
    error,
    setPage: (value: number) => setPage(value),
    reload: () => setAttempt((value) => value + 1),
  }
}
