import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useResource } from './useResource'
import { getApiErrorMessage } from '@/services/api'
import { listSavedViews, type SavedViewFilters, type SavedViewPage } from '@/services/ticketViews.service'

function sameFilters(a: SavedViewFilters, b: SavedViewFilters) {
  const normal = (filters: SavedViewFilters) =>
    JSON.stringify(
      Object.entries(filters)
        .filter(([, value]) => value !== undefined && value !== false && !(Array.isArray(value) && !value.length))
        .map(([key, value]) => [key, Array.isArray(value) ? [...value].sort() : value])
        .sort(([x], [y]) => String(x).localeCompare(String(y))),
    )
  return normal(a) === normal(b)
}

export function useSavedViews(page: SavedViewPage | null, current: SavedViewFilters) {
  const views = useResource(
    useCallback((signal: AbortSignal) => (page ? listSavedViews(page, signal) : Promise.resolve([])), [page]),
  )
  const [busy, setBusy] = useState(false)
  const items = views.data ?? []
  const run = async (action: () => Promise<unknown>, done: string, failed: string) => {
    setBusy(true)
    try {
      await action()
      toast.success(done)
      views.reload()
      return true
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, failed))
      return false
    } finally {
      setBusy(false)
    }
  }
  return {
    page,
    current,
    items,
    busy,
    run,
    available: !!page && !views.error,
    active: items.find((view) => sameFilters(view.filters, current)),
    plain: sameFilters(current, {}),
  }
}

export type SavedViewsState = ReturnType<typeof useSavedViews>
