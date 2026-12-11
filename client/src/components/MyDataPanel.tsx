import '@/privacy.css'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { MyExports } from './DataExports'
import { getApiErrorMessage } from '@/services/api'
import { requestExport, type ExportKind } from '@/services/privacy.service'

/**
 * "Download my data": a ZIP of the account, the requests raised with their
 * conversations, sign-ins, notifications and uploaded files. Once a day.
 */
export function MyDataPanel() {
  return (
    <section className="panel privacy-section" aria-labelledby="my-data-heading">
      <h2 id="my-data-heading">Your data</h2>
      <p className="muted small">
        Download a copy of what the service desk holds about you. It is prepared in the background and can be
        downloaded for 24 hours, once a day. See the <Link to="/privacy">privacy notice</Link> for how long data is
        kept and who to contact.
      </p>
      <ExportButton kind="MY_DATA" label="Download my data" />
    </section>
  )
}

/** Starts an export of the signed-in person's own data or work, and lists it. */
export function ExportButton({ kind, label }: { kind: Extract<ExportKind, 'MY_DATA' | 'MY_WORK'>; label: string }) {
  const [sending, setSending] = useState(false)
  const [started, setStarted] = useState(0)
  return (
    <div className="privacy-stack">
      <div className="button-row">
        <button
          type="button"
          className="button secondary"
          disabled={sending}
          onClick={async () => {
            setSending(true)
            try {
              await requestExport({ kind })
              toast.success('Preparing your file. It appears here when it is ready.')
              setStarted((value) => value + 1)
            } catch (error) {
              toast.error(getApiErrorMessage(error, 'Could not start the export'))
            } finally {
              setSending(false)
            }
          }}
        >
          {label}
        </button>
      </div>
      <MyExports kinds={[kind]} refreshKey={started} />
    </div>
  )
}
