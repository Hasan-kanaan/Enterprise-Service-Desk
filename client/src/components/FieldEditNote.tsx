import type { ReactNode } from 'react'
import { PenLine, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/types/ticketPresentation'

export type FieldAuthor = { name: string; at: string } | null

export function FieldEditNote({
  editors,
  updated,
  conflict,
  author,
  label,
  theirs,
  onKeepMine,
  onUseTheirs,
  onUndo,
}: {
  editors: string[]
  updated: boolean
  conflict: boolean
  author: FieldAuthor
  label: string
  theirs: ReactNode
  onKeepMine: () => void
  onUseTheirs: () => void
  onUndo?: () => void
}) {
  const who = author?.name ?? 'Someone'
  return (
    <>
      {editors.length > 0 && (
        <p className="field-edit-note m-0 flex items-center gap-1.5 text-caption text-primary" role="status">
          <PenLine className="size-3 shrink-0" aria-hidden="true" />
          {editors.join(' and ')} {editors.length === 1 ? 'is' : 'are'} editing this
        </p>
      )}
      {conflict ? (
        <div
          role="group"
          data-invalid=""
          aria-label={`${label}: two versions`}
          className="field-edit-conflict grid min-w-0 gap-2 rounded-md border border-warning bg-surface-2 p-3 text-small"
        >
          <p className="m-0 font-medium text-foreground" role="alert">
            {who} changed this while you were editing{author ? ` (${formatDate(author.at, true)})` : ''}. Your version is still here.
          </p>
          <div className="grid min-w-0 gap-1">
            <span className="text-caption text-muted-foreground">Saved version</span>
            <div className="max-h-48 overflow-auto rounded-md bg-card px-3 py-2 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
              {theirs}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={onKeepMine}>
              Keep my version
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={onUseTheirs}>
              Use the saved version
            </Button>
          </div>
        </div>
      ) : (
        (updated || onUndo) && (
          <p className="field-edit-note m-0 flex flex-wrap items-center gap-1.5 text-caption text-muted-foreground" role="status">
            <RefreshCw className="size-3 shrink-0" aria-hidden="true" />
            {onUndo ? 'Using the saved version.' : `${who} just changed this. You see the new version.`}
            {onUndo && (
              <Button type="button" size="sm" variant="link" onClick={onUndo}>
                Put my version back
              </Button>
            )}
          </p>
        )
      )}
    </>
  )
}
