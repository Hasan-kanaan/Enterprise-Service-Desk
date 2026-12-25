import { AttachmentCard } from './AttachmentCard'
import { AttachmentPicker } from '@/components/patterns/AttachmentPicker'
import { toast } from 'sonner'
import { getApiErrorMessage } from '@/services/api'
import { useCallback, useState } from 'react'
import api from '@/services/api'
import {
  type Attachment,
  downloadAttachment,
  FileUnavailableError,
} from '@/services/attachments.service'
import { useResource } from '@/hooks/useResource'
import { ErrorState } from './TicketUI'
import { formatDate } from '@/types/ticketPresentation'
import { useConfirm } from '@/components/ConfirmDialog'
import { ticketAttachmentProblem, ticketFileTypes } from '@/lib/ticket-files'

export function TicketAttachmentPicker({
  files,
  onChange,
  disabled = false,
  className,
}: {
  files: File[]
  onChange: (files: File[]) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <AttachmentPicker
      label="Attachments"
      optional
      caption="Up to 5 files · 60 MB total · images, documents, logs or video"
      accept={ticketFileTypes}
      files={files}
      onFilesChange={onChange}
      validate={ticketAttachmentProblem}
      disabled={disabled}
      className={className}
    />
  )
}
export function AttachmentList({
  files,
  onDelete,
  disabled = false,
}: {
  files: Attachment[]
  onDelete?: (file: Attachment) => Promise<void>
  disabled?: boolean
}) {
  const [error, setError] = useState<unknown>()
  const [busyIds, setBusyIds] = useState<Set<number>>(() => new Set())
  const [confirm, confirmDialog] = useConfirm()
  const action = async (
    fileId: number,
    run: () => Promise<void>,
    removing = false,
  ) => {
    if (busyIds.has(fileId)) return
    setBusyIds((current) => new Set(current).add(fileId))
    setError(undefined)
    try {
      await run()
      if (removing) toast.success('Attachment deleted')
    } catch (failure) {
      if (failure instanceof FileUnavailableError) {
        toast(failure.message)
        return
      }
      setError(failure)
      toast.error(failure instanceof Error ? failure.message : getApiErrorMessage(failure, 'Could not complete the attachment action.'))
    } finally {
      setBusyIds((current) => {
        const next = new Set(current)
        next.delete(fileId)
        return next
      })
    }
  }
  return (
    <>
      {confirmDialog}
      {!!error && (
        <ErrorState
          error={error}
          message={error instanceof Error ? error.message : undefined}
        />
      )}
      <ul className="attachment-cards m-0 grid list-none gap-2 p-0 empty:hidden">
        {files.map((file) => (
          <li key={file.id}>
            {file.deletedAt ? (
              <span className="text-small text-muted-foreground">
                {file.retentionRemoved
                  ? 'Attachment removed under the retention policy'
                  : 'Attachment deleted'}{' '}
                · {formatDate(file.deletedAt, true)}
              </span>
            ) : (
              <AttachmentCard
                file={file}
                disabled={disabled || busyIds.has(file.id)}
                downloading={busyIds.has(file.id)}
                onDownload={() => void action(file.id, () => downloadAttachment(file))}
                onDelete={onDelete ? async () => {
                  if (await confirm({ title: 'Delete this attachment?', body: `${file.filename} will no longer be downloadable.`, confirmLabel: 'Delete attachment', destructive: true }))
                    void action(file.id, () => onDelete(file), true)
                } : undefined}
              />
            )}
          </li>
        ))}
      </ul>
    </>
  )
}
export function TicketAttachments({ ticketId, refreshKey = 0, liveKey = 0 }: { ticketId: number; refreshKey?: number; liveKey?: number }) {
  const resource = useResource(
    useCallback(
      async (signal: AbortSignal) => (await api.get<Attachment[]>(`/tickets/${ticketId}/attachments`, { signal })).data,
      [ticketId],
    ),
    refreshKey,
    liveKey,
  )
  if (!resource.error && !resource.data?.length) return null
  return (
    <section aria-label="Original request attachments" className="grid gap-2 border-t border-border pt-4">
      <h3 className="m-0 text-label">Files</h3>
      {resource.error ? <ErrorState error={resource.error} onRetry={resource.reload} /> : <AttachmentList files={resource.data!} />}
    </section>
  )
}
