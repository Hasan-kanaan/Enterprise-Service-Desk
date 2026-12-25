import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AdminDialog } from './AdminDialog'
import { Notice } from './patterns/Notice'
import { ReasonField } from './patterns/ReasonField'
import { CodeField } from './TwoStepSetup'
import { LoadingState, ErrorState } from './TicketUI'
import { useResource } from '@/hooks/useResource'
import { validCode } from '@/services/mfa.service'
import { eraseUser, getErasureCheck, handoverLines } from '@/services/privacy.service'
import type { Account } from '@/types/administration'

const MIN_REASON = 10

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
  const message = useRef('')
  const stopped = !!check.data && (check.data.onHold || check.data.blocked)
  const ready = !!check.data && !stopped
  const missing = !ready
    ? undefined
    : reason.trim().length < MIN_REASON
      ? 'Give a reason of at least 10 characters.'
      : name.trim() !== account.displayName
        ? `Type ${account.displayName} exactly as shown.`
        : !validCode(code)
          ? 'Enter the 6-digit code from your authenticator app.'
          : undefined
  return (
    <AdminDialog
      title={`Erase ${account.displayName}?`}
      description="This can’t be undone."
      submitLabel="Erase for good"
      busyLabel="Erasing…"
      destructive
      onClose={onClose}
      onDone={() => onDone(message.current)}
      valid={ready && !missing}
      noSubmit={stopped}
      missing={missing}
      submit={async () => {
        const result = await eraseUser(account.id, { reason: reason.trim(), confirmName: name.trim(), code })
        message.current = result.message
      }}
    >
      {check.loading && !check.data ? (
        <LoadingState label="Checking what they still hold..." variant="form" />
      ) : !check.data ? (
        <ErrorState error={check.error} onRetry={check.reload} resourceName="erasure check" />
      ) : check.data.onHold ? (
        <Notice tone="warning">
          {account.displayName} is on legal hold. Release the hold in <Link to="/admin/data-protection">Data protection</Link> first.
        </Notice>
      ) : check.data.blocked ? (
        <Notice tone="warning" title="Hand this over first:" items={handoverLines(check.data.work)} />
      ) : (
        <>
          <Notice
            tone="danger"
            title="What happens"
            items={[
              `Their name and email become “Former user #${account.id}”, also in the audit log.`,
              'Their sign-in, settings, notifications and saved views are deleted.',
              'Requests they raised lose their content.',
              `What they wrote on other people’s tickets stays, under “Former user #${account.id}”.`,
              'Backups keep the old data until they expire.',
            ]}
          />
          <ReasonField value={reason} onChange={setReason} minLength={MIN_REASON} hint="At least 10 characters. Kept in the audit log." />
          <label className="field">
            Type {account.displayName} to confirm
            <input value={name} autoComplete="off" maxLength={100} onChange={(event) => setName(event.target.value)} />
          </label>
          <CodeField value={code} onChange={setCode} label="Code from your authenticator app" />
        </>
      )}
    </AdminDialog>
  )
}
