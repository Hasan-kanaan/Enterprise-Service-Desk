import { useEffect, useState, type FormEvent, type ReactNode, useRef } from 'react'
import { toast } from 'sonner'
import { Download } from 'lucide-react'
import { Modal } from './Modal'
import { RadioCards } from './patterns/RadioCards'
import { ReasonField } from './patterns/ReasonField'
import { TableCard, TableCardHeader } from './patterns/TableCard'
import { getApiErrorMessage } from '@/services/api'
import {
  downloadExport,
  exportKindLabels,
  exportStatusLabels,
  formatBytes,
  getMyExports,
  requestExport,
  type DataExport,
  type ExportKind,
} from '@/services/privacy.service'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

const busy = (item: DataExport) => item.status === 'QUEUED' || item.status === 'RUNNING'
const when = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function MyExports({
  kinds,
  refreshKey = 0,
  title,
  empty,
}: {
  kinds: ExportKind[]
  refreshKey?: number
  title?: string
  empty?: ReactNode
}) {
  const [items, setItems] = useState<DataExport[] | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    getMyExports(controller.signal)
      .then((all) => setItems(all.filter((item) => kinds.includes(item.kind))))
      .catch(() => {
        if (!controller.signal.aborted) setItems([])
      })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- kinds is a constant list per caller
  }, [tick, refreshKey])
  const waiting = items?.some(busy) ?? false
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setTick((value) => value + 1), 4000)
    return () => clearTimeout(timer)
  }, [waiting, items])
  if (!items?.length && !(items && empty)) return null
  const list = items.length ? (
    <ul className="m-0 list-none p-0">
      {items.map((item) => <MyExport key={item.id} item={item} />)}
    </ul>
  ) : (
    empty
  )
  if (!title) return <div className="rounded-lg border border-border">{list}</div>
  return (
    <TableCard role="region" aria-label={title}>
      <TableCardHeader title={title} />
      {list}
    </TableCard>
  )
}

const statusTones: Record<DataExport['status'], 'info' | 'success' | 'danger' | 'neutral'> = {
  QUEUED: 'info',
  RUNNING: 'info',
  READY: 'success',
  FAILED: 'danger',
  EXPIRED: 'neutral',
}

function MyExport({ item }: { item: DataExport }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-6 max-sm:px-4 py-3 last:border-b-0">
      <div className="grid min-w-0 gap-0.5">
        <span className="text-small font-medium">
          {exportKindLabels[item.kind]} ({item.format})
        </span>
        <span className="text-caption text-muted-foreground [overflow-wrap:anywhere]">
          {[
            item.subject?.displayName,
            item.ticketCount !== null && item.ticketCount !== undefined && `${item.ticketCount} ${item.ticketCount === 1 ? 'ticket' : 'tickets'}`,
            `Asked for ${when(item.createdAt)}`,
            item.status === 'READY' && item.expiresAt && `Until ${when(item.expiresAt)}`,
            item.status === 'FAILED' && item.error,
          ].filter(Boolean).join(' · ')}
        </span>
      </div>
      {item.status === 'READY' ? (
        <Button
          variant="secondary"
          size="sm"
          type="button"
          onClick={() =>
            void downloadExport(item).catch((error: unknown) =>
              toast.error(getApiErrorMessage(error, 'Could not download the export')),
            )
          }
        >
          <Download aria-hidden="true" />
          Download {formatBytes(item.byteSize)}
        </Button>
      ) : (
        <Badge tone={statusTones[item.status]}>{exportStatusLabels[item.status]}</Badge>
      )}
    </li>
  )
}

export function ExportTable({ items }: { items: DataExport[] }) {
  return (
    <Table label="Exports" className="phone-rows sm:min-w-[760px]">
      <TableHeader>
        <tr>
          <TableHead scope="col">Asked for</TableHead>
          <TableHead scope="col">By</TableHead>
          <TableHead scope="col">Export</TableHead>
          <TableHead scope="col">Tickets</TableHead>
          <TableHead scope="col">Reason</TableHead>
          <TableHead scope="col">Status</TableHead>
        </tr>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.id}>
            <TableCell data-cell="dot" className="whitespace-nowrap text-muted-foreground">{when(item.createdAt)}</TableCell>
            <TableCell data-cell="dot">{item.requestedBy?.displayName ?? '—'}</TableCell>
            <TableCell data-cell="line" className="max-sm:order-first max-sm:!text-small max-sm:font-medium max-sm:!text-foreground">
              {exportKindLabels[item.kind]} ({item.format})
              {item.subject && <span className="block text-caption text-muted-foreground">{item.subject.displayName}</span>}
            </TableCell>
            <TableCell data-label="Tickets" className="tabular-nums">{item.ticketCount ?? '—'}</TableCell>
            <TableCell data-cell="line" className="[overflow-wrap:anywhere]">{item.reason || '—'}</TableCell>
            <TableCell data-cell="line">
              <Badge tone={statusTones[item.status]}>{exportStatusLabels[item.status]}</Badge>
              {item.status === 'READY' && item.expiresAt && (
                <span className="mt-1 block text-caption text-muted-foreground">Until {when(item.expiresAt)}</span>
              )}
              {item.status === 'FAILED' && item.error && <span className="mt-1 block text-caption text-danger">{item.error}</span>}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

const exportFormats = [
  { value: 'CSV' as const, label: 'CSV', description: 'One row per ticket, for spreadsheets.' },
  { value: 'ZIP' as const, label: 'ZIP', description: 'The CSV plus every conversation and internal note. Attachment names only.' },
]

export function TicketExportDialog({
  filters,
  onClose,
}: {
  filters: Record<string, string | number>
  onClose: () => void
}) {
  const [format, setFormat] = useState<'CSV' | 'ZIP'>('CSV')
  const [reason, setReason] = useState('')
  const [sending, setSending] = useState(false)
  const started = useRef(false)
  const [done, setDone] = useState(0)
  const valid = reason.trim().length >= 10
  const start = async (event: FormEvent) => {
    event.preventDefault()
    if (!valid || started.current) return
    started.current = true
    setSending(true)
    try {
      const created = await requestExport({ kind: 'ALL_TICKETS', format, filters, reason: reason.trim() })
      toast.success(`Preparing ${created.ticketCount ?? ''} tickets. The file appears below when it is ready.`)
      setDone((value) => value + 1)
      setReason('')
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not start the export'))
    } finally {
      started.current = false
      setSending(false)
    }
  }
  return (
    <Modal title="Export these tickets" description="Everything that matches the current filters." onClose={onClose} busy={sending}>
      <form onSubmit={start}>
        <fieldset disabled={sending}>
          <RadioCards legend="Format" value={format} options={exportFormats} onChange={setFormat} />
          <ReasonField
            label="Why do you need this export?"
            value={reason}
            onChange={setReason}
            minLength={10}
            hint="At least 10 characters. Kept in the audit log."
          />
          <p className="m-0 text-caption text-muted-foreground">
            The super admin is told who exported what and why. Only you can download the file, for 24 hours. Requests still waiting for
            approval are left out.
          </p>
          <MyExports kinds={['ALL_TICKETS']} refreshKey={done} />
        </fieldset>
        <div className="form-footer">
          {!valid && !sending && <p className="form-reason" role="status">Give a reason of at least 10 characters.</p>}
          <Button variant="secondary" type="button" onClick={onClose} disabled={sending}>
            Close
          </Button>
          <Button type="submit" disabled={!valid || sending}>
            {sending ? 'Starting…' : 'Export'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
