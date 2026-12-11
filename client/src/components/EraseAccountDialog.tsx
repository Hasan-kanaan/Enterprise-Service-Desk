import '@/privacy.css'
import { useCallback, useState } from 'react'
import { AdminDialog } from './AdminDialog'
import { CodeField } from './TwoStepSetup'
import { LoadingState, ErrorState } from './TicketUI'
import { useResource } from '@/hooks/useResource'
import { validCode } from '@/services/mfa.service'
import { eraseUser, getErasureCheck, handoverLines } from '@/services/privacy.service'
import type { Account } from '@/types/administration'

/**
 * Erases one person for a formal request: their profile is scrubbed to
 * "Former user #id", their personal data deleted and the tickets they raised
 * anonymized. Allowed once nothing is left to hand over and no legal hold
 * applies; needs a reason, their name typed in and a fresh code.
 */
export function EraseAccountDialog({
  account,
  onClose,
  onDone,
}: {
  account: Account
  onClose: () => void
  onDone: (message: string) => void
}) {
  const load = useCallback((signal: AbortSignal) => getErasureCheck(account.id, signal), [account.id])
  const check = useResource(load)
  const [reason, setReason] = useState('')
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [message, setMessage] = useState('')
  const ready = !!check.data && !check.data.blocked && !check.data.onHold
  return (
    <AdminDialog
      title={`Erase ${account.displayName}?`}
      onClose={onClose}
      onDone={() => onDone(message)}
      valid={ready && reason.trim().length >= 10 && name.trim() === account.displayName && validCode(code)}
      submit={async () => {
        const result = await eraseUser(account.id, { reason: reason.trim(), confirmName: name.trim(), code })
        setMessage(result.message)
      }}
    >
      {check.loading && !check.data ? (
        <LoadingState label="Checking what they still hold..." variant="form" />
      ) : !check.data ? (
        <ErrorState error={check.error} onRetry={check.reload} resourceName="erasure check" />
      ) : check.data.onHold ? (
        <p className="notice warning">
          {account.displayName} is on legal hold. Release the hold on Data protection before erasing them.
        </p>
      ) : check.data.blocked ? (
        <div className="notice warning">
          <div>
            <p>Hand this over before erasing {account.displayName}:</p>
            <ul className="privacy-list">
              {handoverLines(check.data.work).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <div className="privacy-stack">
          <p className="notice warning">
            This cannot be undone. Their name and email are replaced by "Former user #{account.id}", their sign-in,
            settings, notifications and saved views are deleted, the requests they raised lose their content, and their
            name is taken out of the audit log. What they wrote on other people's tickets stays, under "Former user #
            {account.id}". Backups keep the old data until they expire.
          </p>
          <label className="field">
            Reason
            <textarea rows={2} value={reason} minLength={10} maxLength={500} onChange={(event) => setReason(event.target.value)} />
            <span className="small muted">At least 10 characters, e.g. the request reference. Kept in the audit log.</span>
          </label>
          <label className="field">
            Type {account.displayName} to confirm
            <input value={name} autoComplete="off" maxLength={100} onChange={(event) => setName(event.target.value)} />
          </label>
          <CodeField value={code} onChange={setCode} label="Code from your authenticator app" />
        </div>
      )}
    </AdminDialog>
  )
}
