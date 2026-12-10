import { useState } from 'react'
import { toast } from 'sonner'
import { usePagedList } from '@/hooks/usePagedList'
import { ListContinuation } from '@/components/ListContinuation'
import { RefreshSurface } from '@/components/RefreshSurface'
import { AdminDialog } from '@/components/AdminDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/TicketUI'
import {
  ADMIN_APPROVAL_REASON_MIN,
  approvalRuleLabels,
  approverSlotLabels,
  approveOnBehalf,
  skipApproval,
  type AdminPendingApproval,
} from '@/services/approvals.service'
import { formatDate } from '@/types/ticketPresentation'

type Action =
  | { kind: 'approve'; request: AdminPendingApproval; approverId: number }
  | { kind: 'skip'; request: AdminPendingApproval }

const blockedText = {
  OWN_REQUEST: "This is your own request: you can't approve or skip it.",
  APPROVER:
    "You're an approver on this request. Give your own decision from Approvals.",
} as const

/**
 * Requests waiting for line manager approval, oldest first. Administrators
 * can approve for an approver who hasn't decided, or skip approval, with a
 * reason that is audited. They never see the request's conversation.
 */
export function AdminApprovalsPage() {
  const resource = usePagedList<AdminPendingApproval>('/admin/approvals')
  const [action, setAction] = useState<Action | null>(null)
  const [reason, setReason] = useState('')
  const open = (next: Action) => {
    setReason('')
    setAction(next)
  }
  return (
    <RefreshSurface busy={!!(resource.loading && resource.items.length)}>
      <div className="ticket-workspace">
        <header className="page-heading">
          <div>
            <h1>Waiting approvals</h1>
            <p className="muted">
              Requests waiting for a line manager, oldest first. Approve on
              behalf of an approver, or skip approval, when a request is
              stuck. Both need a reason, are recorded in the audit log, and
              notify the requester, the approvers and the responsible manager.
            </p>
          </div>
        </header>
        <section className="panel">
          {resource.loading && !resource.items.length ? (
            <LoadingState label="Loading approvals..." />
          ) : resource.error && !resource.items.length ? (
            <ErrorState error={resource.error} onRetry={resource.reload} />
          ) : !resource.items.length ? (
            <EmptyState title="Nothing is waiting for approval">
              <p>Requests that need a line manager's approval appear here.</p>
            </EmptyState>
          ) : (
            <ul className="approval-list admin-approval-list">
              {resource.items.map((item) => (
                <li key={item.id}>
                  <strong>{item.title}</strong>
                  <p className="small muted">
                    Request #{item.ticketId} · {item.category} · from{' '}
                    {item.requester.displayName} · waiting since{' '}
                    {formatDate(item.requestedAt, true)} ·{' '}
                    {approvalRuleLabels[item.rule]}
                  </p>
                  {item.waitingForRequester && (
                    <span className="approval-state approval-pending">Waiting for the requester's answer</span>
                  )}
                  <ul className="approver-list">
                    {item.approvers.map((approver) => (
                      <li key={approver.id}>
                        <strong>{approver.user.displayName}</strong>{' '}
                        <span className="muted">
                          {approverSlotLabels[approver.slot]} · asked{' '}
                          {formatDate(approver.askedAt, true)}
                          {approver.active ? '' : ' · inactive'}
                          {approver.escalatedAt ? ' · passed up the chain' : ''}
                        </span>
                        <span
                          className={`approver-decision approver-${(approver.decision ?? 'waiting').toLowerCase()}`}
                        >
                          {approver.decision === 'APPROVED'
                            ? 'Approved'
                            : 'No decision yet'}
                        </span>
                        {!item.blocked && !approver.decision && (
                          <button
                            type="button"
                            className="button secondary"
                            onClick={() =>
                              open({
                                kind: 'approve',
                                request: item,
                                approverId: approver.id,
                              })
                            }
                          >
                            Approve on behalf of {approver.user.displayName}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {item.blocked ? (
                    <p className="small notice">{blockedText[item.blocked]}</p>
                  ) : (
                    <div className="button-row">
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => open({ kind: 'skip', request: item })}
                      >
                        Skip approval
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <ListContinuation resource={resource} />
        </section>
      </div>
      {action && (
        <AdminDialog
          title={
            action.kind === 'skip'
              ? `Skip approval for request #${action.request.ticketId}?`
              : `Approve request #${action.request.ticketId} on behalf of ${
                  action.request.approvers.find((a) => a.id === action.approverId)
                    ?.user.displayName ?? 'the approver'
                }?`
          }
          onClose={() => setAction(null)}
          onReload={resource.reload}
          valid={reason.trim().length >= ADMIN_APPROVAL_REASON_MIN}
          submit={async () => {
            const result =
              action.kind === 'skip'
                ? await skipApproval(action.request.ticketId, reason.trim())
                : await approveOnBehalf(
                    action.request.ticketId,
                    action.approverId,
                    reason.trim(),
                  )
            toast.success(
              result.decided
                ? 'The request is now with support'
                : 'Recorded. Other approvers still need to approve.',
            )
          }}
          onDone={() => {
            setAction(null)
            resource.reload()
          }}
        >
          <p className="notice warning">
            {action.kind === 'skip'
              ? 'The request goes to support as if no approval were needed. The requester sees your name and reason in its history.'
              : action.request.rule === 'ALL'
                ? 'Every line manager must approve this request, so the others are still needed unless you approve for each of them.'
                : 'This decides the request: it goes to support now.'}
          </p>
          <label className="field">
            Reason
            <textarea
              aria-label="Reason"
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Approver is on leave until next month, confirmed with their manager"
            />
          </label>
          <p className="small muted">
            At least {ADMIN_APPROVAL_REASON_MIN} characters. Recorded in the
            audit log.
          </p>
        </AdminDialog>
      )}
    </RefreshSurface>
  )
}
