import { useState } from 'react'
import { BookmarkPlus, RefreshCw, Trash2 } from 'lucide-react'
import type { SavedViewsState } from '@/hooks/useSavedViews'
import {
  createSavedView,
  deleteSavedView,
  updateSavedView,
  type SavedView,
  type SavedViewFilters,
} from '@/services/ticketViews.service'
import { useConfirm } from '@/components/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { ActionMenu, ActionMenuItem } from './ActionMenu'

export function SaveViewButton({ views }: { views: SavedViewsState }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  if (!views.available || !views.page || views.active) return null
  const { page, current } = views
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || views.busy) return
    if (await views.run(() => createSavedView(page, trimmed, current), 'View saved', 'Could not save the view.')) {
      setOpen(false)
      setName('')
    }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="secondary" type="button" disabled={views.busy}>
          <BookmarkPlus aria-hidden="true" />Save view
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-3" align="end" aria-label="Save view">
        <form className="grid gap-2.5" onSubmit={save}>
          <label className="grid gap-1.5 text-label">
            Name
            <Input aria-label="View name" maxLength={60} value={name} placeholder="e.g. My urgent ones" onChange={(event) => setName(event.target.value)} />
          </label>
          <span className="text-caption text-muted-foreground">Keeps the filters, search and order you see now.</span>
          <Button className="justify-self-end" size="sm" disabled={views.busy || !name.trim()}>Save</Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

export function SavedViewPills({ views, allLabel, onApply }: { views: SavedViewsState; allLabel: string; onApply: (filters: SavedViewFilters) => void }) {
  const [confirm, confirmDialog] = useConfirm()
  if (!views.available || !views.items.length) return null
  const remove = async (view: SavedView) => {
    if (
      !(await confirm({
        title: `Delete the view “${view.name}”?`,
        body: 'Your filters on this page stay as they are.',
        confirmLabel: 'Delete view',
        destructive: true,
      }))
    )
      return
    void views.run(() => deleteSavedView(view.id), 'View deleted', 'Could not delete the view.')
  }
  const pill = 'inline-flex max-w-full items-center rounded-full border border-input bg-card text-small'
  const press =
    'min-h-8 cursor-pointer truncate rounded-full border-0 bg-transparent px-3.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:text-foreground max-sm:min-h-10'
  return (
    <div className="saved-views flex flex-wrap items-center gap-2" aria-label="Saved views" role="group">
      {confirmDialog}
      <span className={cn(pill, views.plain && 'border-primary bg-primary-soft')}>
        <button type="button" className={press} aria-pressed={views.plain} onClick={() => onApply({})}>{allLabel}</button>
      </span>
      {views.items.map((view) => (
        <span key={view.id} className={cn(pill, view === views.active && 'border-primary bg-primary-soft')}>
          <button type="button" className={cn(press, 'pr-1')} aria-pressed={view === views.active} disabled={views.busy} onClick={() => onApply(view.filters)}>
            {view.name}
          </button>
          <ActionMenu label={`Options for view ${view.name}`} heading={view.name} triggerClassName="-my-1.5">
            <ActionMenuItem
              icon={<RefreshCw />}
              disabled={views.busy || view === views.active}
              reason={view === views.active ? 'Already uses these filters' : undefined}
              onClick={() =>
                void views.run(() => updateSavedView(view.id, { filters: views.current }), `“${view.name}” updated`, 'Could not update the view.')
              }
            >
              Replace with current filters
            </ActionMenuItem>
            <ActionMenuItem icon={<Trash2 />} destructive disabled={views.busy} onClick={() => void remove(view)}>
              Delete view
            </ActionMenuItem>
          </ActionMenu>
        </span>
      ))}
    </div>
  )
}
