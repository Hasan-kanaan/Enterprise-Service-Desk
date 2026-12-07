import { useCallback, useState } from 'react'
import { Bookmark, BookmarkPlus, RefreshCw, X } from 'lucide-react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import {
  createSavedView,
  deleteSavedView,
  listSavedViews,
  updateSavedView,
  type SavedView,
  type SavedViewFilters,
  type SavedViewPage,
} from '@/services/ticketViews.service'

/** Same filters, ignoring key order and empty values. */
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

/**
 * A person's saved filter sets for one work page: one click applies a view,
 * and the current filters can be saved under a name. Private to its owner.
 */
export function SavedViews({
  page,
  current,
  onApply,
}: {
  page: SavedViewPage
  current: SavedViewFilters
  onApply: (filters: SavedViewFilters) => void
}) {
  const views = useResource(useCallback((signal: AbortSignal) => listSavedViews(page, signal), [page]))
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const items = views.data ?? []
  const active = items.find((view) => sameFilters(view.filters, current))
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
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || busy) return
    if (await run(() => createSavedView(page, trimmed, current), 'View saved', 'Could not save the view.')) {
      setNaming(false)
      setName('')
    }
  }
  const remove = (view: SavedView) => {
    if (!window.confirm(`Delete the view "${view.name}"?`)) return
    void run(() => deleteSavedView(view.id), 'View deleted', 'Could not delete the view.')
  }
  if (views.error) return null
  return (
    <div className="saved-views" aria-label="Saved views" role="group">
      {items.map((view) => (
        <span key={view.id} className={`saved-view${view === active ? ' active' : ''}`}>
          <button
            type="button"
            className="saved-view-apply"
            aria-pressed={view === active}
            disabled={busy}
            onClick={() => onApply(view.filters)}
          >
            <Bookmark size={13} aria-hidden="true" />
            {view.name}
          </button>
          <button
            type="button"
            className="saved-view-remove"
            aria-label={`Delete view ${view.name}`}
            disabled={busy}
            onClick={() => remove(view)}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </span>
      ))}
      {naming ? (
        <form className="saved-view-form" onSubmit={save}>
          <input
            aria-label="View name"
            autoFocus
            maxLength={60}
            value={name}
            placeholder="e.g. My urgent ones"
            onChange={(event) => setName(event.target.value)}
          />
          <button className="button primary" disabled={busy || !name.trim()}>
            Save
          </button>
          <button type="button" className="text-button" onClick={() => { setNaming(false); setName('') }}>
            Cancel
          </button>
        </form>
      ) : (
        <>
          {!active && (
            <button type="button" className="text-button" disabled={busy} onClick={() => setNaming(true)}>
              <BookmarkPlus size={15} aria-hidden="true" /> Save current view
            </button>
          )}
          {!active && items.length > 0 && (
            <ReplaceMenu
              items={items}
              busy={busy}
              onReplace={(view) =>
                void run(
                  () => updateSavedView(view.id, { filters: current }),
                  `"${view.name}" updated`,
                  'Could not update the view.',
                )
              }
            />
          )}
        </>
      )}
    </div>
  )
}

/** Overwrites a saved view's filters with the ones on screen. */
function ReplaceMenu({
  items,
  busy,
  onReplace,
}: {
  items: SavedView[]
  busy: boolean
  onReplace: (view: SavedView) => void
}) {
  return (
    <label className="saved-view-replace">
      <RefreshCw size={14} aria-hidden="true" />
      <select
        aria-label="Update a saved view with the current filters"
        value=""
        disabled={busy}
        onChange={(event) => {
          const view = items.find((item) => item.id === Number(event.target.value))
          if (view) onReplace(view)
        }}
      >
        <option value="">Update a view…</option>
        {items.map((view) => (
          <option key={view.id} value={view.id}>
            {view.name}
          </option>
        ))}
      </select>
    </label>
  )
}
