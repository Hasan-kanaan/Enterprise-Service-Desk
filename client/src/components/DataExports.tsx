import '@/privacy.css'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Download } from 'lucide-react'
import { Modal } from './Modal'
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

const busy = (item: DataExport) => item.status === 'QUEUED' || item.status === 'RUNNING'
const when = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/**
 * The signed-in person's exports of the given kinds. While one is being
 * prepared the list checks again every few seconds; a ready file can be
 * downloaded for 24 hours.
 */
export function MyExports({ kinds, refreshKey = 0 }: { kinds: ExportKind[]; refreshKey?: number }) {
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
  if (!items?.length) return null
  return <ExportTable items={items} downloadable />
}

export function ExportTable({
  items,
  downloadable = false,
  showRequester = false,
}: {
  items: DataExport[]
  downloadable?: boolean
  showRequester?: boolean
}) {
  return (
    <div className="privacy-table-wrap">
      <table className="privacy-table">
        <thead>
          <tr>
            <th scope="col">Asked for</th>
            {showRequester && <th scope="col">By</th>}
            <th scope="col">Export</th>
            <th scope="col">Tickets</th>
            <th scope="col">Status</th>
            {showRequester && <th scope="col">Reason</th>}
            {downloadable && <th scope="col"><span className="sr-only">Download</span></th>}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>{when(item.createdAt)}</td>
              {showRequester && <td>{item.requestedBy?.displayName ?? ''}</td>}
              <td>
                {exportKindLabels[item.kind]} ({item.format})
                {item.subject && <span className="muted"> · {item.subject.displayName}</span>}
              </td>
              <td>{item.ticketCount ?? ''}</td>
              <td>
                {exportStatusLabels[item.status]}
                {item.status === 'READY' && item.expiresAt && (
                  <span className="muted small"> · until {when(item.expiresAt)}</span>
                )}
                {item.status === 'FAILED' && item.error && <span className="muted small"> · {item.error}</span>}
              </td>
              {showRequester && <td className="small">{item.reason ?? ''}</td>}
              {downloadable && (
                <td>
                  {item.status === 'READY' && (
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() =>
                        void downloadExport(item).catch((error: unknown) =>
                          toast.error(getApiErrorMessage(error, 'Could not download the export')),
                        )
                      }
                    >
                      <Download size={16} aria-hidden="true" /> Download {formatBytes(item.byteSize)}
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Asks for an export of the tickets a list shows. A reason is required and
 * the super admin is told; the cap is checked by the server.
 */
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
  const [done, setDone] = useState(0)
  const valid = reason.trim().length >= 10
  return (
    <Modal title="Export these tickets" onClose={onClose} busy={sending}>
      <form
        className="privacy-stack"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!valid || sending) return
          setSending(true)
          try {
            const created = await requestExport({ kind: 'ALL_TICKETS', format, filters, reason: reason.trim() })
            toast.success(`Preparing ${created.ticketCount ?? ''} tickets. The file appears below when it is ready.`)
            setDone((value) => value + 1)
            setReason('')
          } catch (error) {
            toast.error(getApiErrorMessage(error, 'Could not start the export'))
          } finally {
            setSending(false)
          }
        }}
      >
        <p className="muted small">
          Exports the tickets matching the current filters (requests still waiting for approval are left out). The super
          admin is told who exported what and why. The file can be downloaded by you only, for 24 hours.
        </p>
        <fieldset className="field">
          <legend>Format</legend>
          <label className="check-option">
            <input type="radio" name="export-format" checked={format === 'CSV'} onChange={() => setFormat('CSV')} />
            <span>CSV: one row per ticket, for spreadsheets</span>
          </label>
          <label className="check-option">
            <input type="radio" name="export-format" checked={format === 'ZIP'} onChange={() => setFormat('ZIP')} />
            <span>ZIP: the CSV plus every ticket with its conversation and internal notes (attachment names only)</span>
          </label>
        </fieldset>
        <label className="field">
          Why do you need this export?
          <textarea
            value={reason}
            required
            minLength={10}
            maxLength={500}
            rows={3}
            onChange={(event) => setReason(event.target.value)}
          />
          <span className="small muted">At least 10 characters. Kept in the audit log.</span>
        </label>
        <div className="button-row">
          <button type="button" className="button secondary" onClick={onClose} disabled={sending}>
            Close
          </button>
          <button className="button primary" disabled={!valid || sending}>
            {sending ? 'Starting…' : 'Export'}
          </button>
        </div>
        <MyExports kinds={['ALL_TICKETS']} refreshKey={done} />
      </form>
    </Modal>
  )
}
