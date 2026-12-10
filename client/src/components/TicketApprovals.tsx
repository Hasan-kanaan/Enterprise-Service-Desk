import {
  approvalRuleLabels,
  approvalStateLabel,
  approverSlotLabels,
  skipText,
  type ApproverRow,
  type TicketApprovalRecord,
} from '@/services/approvals.service'
import { formatDate } from '@/types/ticketPresentation'

export function ApproverList({ approvers }: { approvers: ApproverRow[] }) {
  return (
    <ul className="approver-list">
      {approvers.map((approver) => (
        <li key={`${approver.user.id}-${approver.askedAt}`}>
          <strong>{approver.user.displayName}</strong>{' '}
          <span className="muted">
            {approverSlotLabels[approver.slot]}
            {approver.escalatedFrom
              ? ` (for ${approver.escalatedFrom.displayName})`
              : ''}
          </span>
          <span className={`approver-decision approver-${(approver.decision ?? 'waiting').toLowerCase()}`}>
            {approver.decision === 'APPROVED' && approver.actedBy
              ? `Approved by ${approver.actedBy.displayName} on behalf of ${approver.user.displayName} ${formatDate(approver.decidedAt!, true)}`
              : approver.decision === 'APPROVED'
              ? `Approved ${formatDate(approver.decidedAt!, true)}`
              : approver.decision === 'DECLINED'
                ? `Declined ${formatDate(approver.decidedAt!, true)}`
                : 'No decision yet'}
          </span>
          {approver.comment && <p className="small">{approver.comment}</p>}
          {approver.actedReason && (
            <p className="small">Reason given: {approver.actedReason}</p>
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * Line manager approval on a ticket page: who was asked, their decisions,
 * and any skip. The requester and support both see it; approvers' comments
 * stay on the approval page.
 */
export function TicketApprovals({
  approvals,
}: {
  approvals: TicketApprovalRecord[] | undefined
}) {
  if (!approvals?.length) return null
  return (
    <section className="panel detail-body ticket-approvals">
      <h2>Approval</h2>
      {approvals.map((approval) => (
        <div key={approval.id} className="approval-round">
          <p>
            <strong>{approvalStateLabel(approval)}</strong>
            {approval.state !== 'SKIPPED' && (
              <span className="muted"> · {approvalRuleLabels[approval.rule]}</span>
            )}
          </p>
          {approval.skipReason === 'ADMIN_SKIPPED' ? (
            <>
              <p className="small muted">
                {skipText(approval)} {formatDate(approval.decidedAt ?? approval.requestedAt, true)}
              </p>
              <ApproverList approvers={approval.approvers} />
            </>
          ) : approval.skipReason ? (
            <p className="small muted">
              {skipText(approval)}
              {approval.recordedBy ? ` Moved by ${approval.recordedBy.displayName}.` : ''}{' '}
              {formatDate(approval.requestedAt, true)}
            </p>
          ) : (
            <>
              <p className="small muted">
                Asked {formatDate(approval.requestedAt, true)}
                {approval.source === 'DEPARTMENT_HEAD'
                  ? ' (no line manager could approve, so the department head was asked)'
                  : ''}
              </p>
              <ApproverList approvers={approval.approvers} />
            </>
          )}
        </div>
      ))}
    </section>
  )
}

/** The requester's banner while their request waits for approval. */
export function PendingApprovalNotice({
  approvals,
}: {
  approvals: TicketApprovalRecord[] | undefined
}) {
  const pending = approvals?.find((approval) => approval.state === 'PENDING')
  if (!pending) return null
  const waitingOn = pending.approvers
    .filter((approver) => !approver.decision)
    .map((approver) => approver.user.displayName)
  return (
    <div className="notice warning" role="status">
      <strong>
        Waiting for approval{waitingOn.length ? ` from ${waitingOn.join(', ')}` : ''}.
      </strong>
      <p>
        {pending.rule === 'ALL' && pending.approvers.length > 1
          ? 'Every line manager listed must approve. '
          : ''}
        Support starts work once it is approved. While it waits it can't be
        changed and has no conversation: if something is wrong, cancel it and
        submit a new request.
      </p>
    </div>
  )
}
