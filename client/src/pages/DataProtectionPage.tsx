import '@/privacy.css'
import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { PersonFilter } from '@/components/PersonFilter'
import { ExportTable, MyExports } from '@/components/DataExports'
import { getApiErrorMessage } from '@/services/api'
import {
  getAllExports,
  getLegalHolds,
  placeLegalHold,
  releaseLegalHold,
  requestExport,
  type LegalHold,
} from '@/services/privacy.service'

const when = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/**
 * The super admin's data protection tools: legal holds, every export anyone
 * asked for (all-tickets exports alert the super admin), and one person's
 * data for a formal access request. Erasure is on Accounts; retention
 * periods are on Settings.
 */
export function DataProtectionPage() {
  const [version, setVersion] = useState(0)
  const reload = () => setVersion((value) => value + 1)
  return (
    <div className="settings-page">
      <header className="page-heading">
        <div>
          <h1>Data protection</h1>
          <p className="muted">
            Legal holds, exports and access requests. Retention periods are on{' '}
            <Link to="/admin/settings#data-retention">Settings</Link>; erasing a person is on{' '}
            <Link to="/admin/accounts">Accounts</Link>. The public <Link to="/privacy">privacy notice</Link> follows the
            settings.
          </p>
        </div>
      </header>
      <LegalHolds version={version} onChange={reload} />
      <PersonExport onDone={reload} />
      <ExportsLog version={version} />
    </div>
  )
}

function LegalHolds({ version, onChange }: { version: number; onChange: () => void }) {
  const [showReleased, setShowReleased] = useState(false)
  const load = useCallback((signal: AbortSignal) => getLegalHolds(showReleased, signal), [showReleased])
  const holds = useResource(load, version)
  const [ticket, setTicket] = useState('')
  const [person, setPerson] = useState<number>()
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [releasing, setReleasing] = useState<LegalHold | null>(null)
  const ticketId = Number(ticket.replace(/^#/, ''))
  const target = ticket ? (Number.isInteger(ticketId) && ticketId > 0 ? { ticketId } : null) : person ? { userId: person } : null
  return (
    <section className="panel privacy-section" aria-labelledby="legal-holds">
      <h2 id="legal-holds">Legal holds</h2>
      <p className="muted small">
        A hold keeps a ticket, or everything about a person, out of retention and erasure until it is released.
      </p>
      <form
        className="privacy-stack"
        aria-label="Place a legal hold"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!target || reason.trim().length < 10) return
          setSaving(true)
          try {
            await placeLegalHold({ ...target, reason: reason.trim() })
            toast.success('Legal hold placed')
            setTicket('')
            setPerson(undefined)
            setReason('')
            onChange()
          } catch (error) {
            toast.error(getApiErrorMessage(error, 'Could not place the hold'))
          } finally {
            setSaving(false)
          }
        }}
      >
        <label className="field">
          Ticket number
          <input
            inputMode="numeric"
            value={ticket}
            placeholder="e.g. 1234"
            disabled={saving || !!person}
            onChange={(event) => setTicket(event.target.value.trim())}
          />
        </label>
        {!ticket && <PersonFilter kind="requester" label="Or a person" value={person} onChange={setPerson} />}
        <label className="field">
          Reason
          <textarea
            rows={2}
            value={reason}
            minLength={10}
            maxLength={500}
            disabled={saving}
            onChange={(event) => setReason(event.target.value)}
          />
          <span className="small muted">At least 10 characters, e.g. the case reference.</span>
        </label>
        <div className="button-row">
          <button className="button primary" disabled={saving || !target || reason.trim().length < 10}>
            Place hold
          </button>
        </div>
      </form>
      <label className="check-option">
        <input type="checkbox" checked={showReleased} onChange={(event) => setShowReleased(event.target.checked)} />
        <span>Show released holds</span>
      </label>
      {holds.loading && !holds.data ? (
        <LoadingState label="Loading holds..." />
      ) : !holds.data ? (
        <ErrorState error={holds.error} onRetry={holds.reload} resourceName="legal holds" />
      ) : !holds.data.length ? (
        <p className="muted">No {showReleased ? '' : 'active '}legal holds.</p>
      ) : (
        <div className="privacy-table-wrap">
          <table className="privacy-table">
            <thead>
              <tr>
                <th scope="col">On</th>
                <th scope="col">Reason</th>
                <th scope="col">Placed</th>
                <th scope="col">Released</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {holds.data.map((hold) => (
                <tr key={hold.id}>
                  <td>
                    {hold.ticket ? (
                      <Link to={`/admin/tickets/${hold.ticket.id}`}>Ticket #{hold.ticket.id}</Link>
                    ) : (
                      hold.user?.displayName
                    )}
                  </td>
                  <td>{hold.reason}</td>
                  <td>
                    {when(hold.placedAt)} <span className="muted small">by {hold.placedBy.displayName}</span>
                  </td>
                  <td>
                    {hold.releasedAt ? (
                      <>
                        {when(hold.releasedAt)}{' '}
                        <span className="muted small">
                          by {hold.releasedBy?.displayName}: {hold.releaseReason}
                        </span>
                      </>
                    ) : (
                      'Active'
                    )}
                  </td>
                  <td>
                    {!hold.releasedAt && (
                      <button type="button" className="button secondary" onClick={() => setReleasing(hold)}>
                        Release
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {releasing && (
        <ReleaseHold
          hold={releasing}
          onClose={() => setReleasing(null)}
          onDone={() => {
            setReleasing(null)
            onChange()
          }}
        />
      )}
    </section>
  )
}

function ReleaseHold({ hold, onClose, onDone }: { hold: LegalHold; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  return (
    <form
      className="privacy-stack privacy-pending"
      aria-label="Release the legal hold"
      onSubmit={async (event) => {
        event.preventDefault()
        if (reason.trim().length < 10) return
        setSaving(true)
        try {
          await releaseLegalHold(hold.id, reason.trim())
          toast.success('Hold released. Retention applies again from the next daily run.')
          onDone()
        } catch (error) {
          toast.error(getApiErrorMessage(error, 'Could not release the hold'))
        } finally {
          setSaving(false)
        }
      }}
    >
      <label className="field">
        Why release the hold on {hold.ticket ? `ticket #${hold.ticket.id}` : hold.user?.displayName}?
        <textarea rows={2} value={reason} minLength={10} maxLength={500} onChange={(event) => setReason(event.target.value)} />
      </label>
      <div className="button-row">
        <button type="button" className="button secondary" onClick={onClose} disabled={saving}>
          Cancel
        </button>
        <button className="button primary" disabled={saving || reason.trim().length < 10}>
          Release hold
        </button>
      </div>
    </form>
  )
}

function PersonExport({ onDone }: { onDone: () => void }) {
  const [person, setPerson] = useState<number>()
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [started, setStarted] = useState(0)
  return (
    <section className="panel privacy-section" aria-labelledby="person-export">
      <h2 id="person-export">One person's data</h2>
      <p className="muted small">
        For a formal access request: a ZIP of everything held about the person, internal notes included. Only you can
        download it, for 24 hours.
      </p>
      <form
        className="privacy-stack"
        aria-label="Export one person's data"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!person || reason.trim().length < 10) return
          setSaving(true)
          try {
            await requestExport({ kind: 'PERSON_DATA', subjectUserId: person, reason: reason.trim() })
            toast.success('Preparing the export. It appears below when it is ready.')
            setReason('')
            setStarted((value) => value + 1)
            onDone()
          } catch (error) {
            toast.error(getApiErrorMessage(error, 'Could not start the export'))
          } finally {
            setSaving(false)
          }
        }}
      >
        <PersonFilter kind="requester" label="Person" value={person} onChange={setPerson} />
        <label className="field">
          Reason
          <textarea rows={2} value={reason} minLength={10} maxLength={500} onChange={(event) => setReason(event.target.value)} />
          <span className="small muted">At least 10 characters, e.g. the request reference.</span>
        </label>
        <div className="button-row">
          <button className="button primary" disabled={saving || !person || reason.trim().length < 10}>
            Export their data
          </button>
        </div>
      </form>
      <MyExports kinds={['PERSON_DATA']} refreshKey={started} />
    </section>
  )
}

function ExportsLog({ version }: { version: number }) {
  const exports = useResource(getAllExports, version)
  return (
    <section className="panel privacy-section" aria-labelledby="exports-log">
      <h2 id="exports-log">Exports</h2>
      <p className="muted small">The latest 100 exports anyone asked for. Each is also in the audit log.</p>
      {exports.loading && !exports.data ? (
        <LoadingState label="Loading exports..." />
      ) : !exports.data ? (
        <ErrorState error={exports.error} onRetry={exports.reload} resourceName="exports" />
      ) : !exports.data.length ? (
        <p className="muted">No exports yet.</p>
      ) : (
        <ExportTable items={exports.data} showRequester />
      )}
    </section>
  )
}
