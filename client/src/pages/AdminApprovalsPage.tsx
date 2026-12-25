import { useState } from 'react'
import { toast } from 'sonner'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useNumberedList } from '@/hooks/useNumberedList'
import { Pagination } from '@/components/patterns/Pagination'
import { RefreshSurface } from '@/components/RefreshSurface'
import { AdminDialog } from '@/components/AdminDialog'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { CircleCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Notice } from '@/components/patterns/Notice'
import { PersonLine } from '@/components/patterns/PersonSearch'
import { ReasonField } from '@/components/patterns/ReasonField'
import { EmptyState } from '@/components/patterns/EmptyState'
import { PageHeader } from '@/components/patterns/PageHeader'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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

export function AdminApprovalsPage() {
  const resource = useNumberedList<AdminPendingApproval>('/admin/approvals')
  const [action, setAction] = useState<Action | null>(null)
  const [reason, setReason] = useState('')
  const phone = useMediaQuery('(max-width: 639px)')
  const open = (next: Action) => {
    setReason('')
    setAction(next)
  }
  return (
    <RefreshSurface busy={resource.refreshing}>
      <div className="ticket-workspace grid gap-6">
        <PageHeader title="Waiting approvals" description="Requests waiting on a line manager, oldest first." />
        <Notice>If a request is stuck, you can approve for an approver or skip approval. Both need a reason and are logged.</Notice>
        {resource.loading && !resource.items.length ? (
          <LoadingState label="Loading approvals..." />
        ) : resource.error && !resource.items.length ? (
          <ErrorState error={resource.error} onRetry={resource.reload} />
        ) : !resource.items.length ? (
          <TableCard>
            <EmptyState
              icon={CircleCheck}
              tone="success"
              title="All caught up"
              description="Requests that need a line manager's approval appear here."
            />
          </TableCard>
        ) : (
          <ul className="m-0 grid list-none gap-4 p-0">
            {resource.items.map((item) => (
              <li key={item.id}>
                <TableCard>
                  <TableCardHeader
                    title={<span className="[overflow-wrap:anywhere]">{item.title}</span>}
                    description={`#${item.ticketId} · ${item.category} · ${item.requester.displayName} · Waiting since ${formatDate(item.requestedAt, true)} · ${approvalRuleLabels[item.rule]}`}
                    actions={
                      (item.waitingForRequester || (!item.blocked && !phone)) && <>
                        {item.waitingForRequester && <Badge tone="warning">Waiting for an answer</Badge>}
                        {!item.blocked && !phone && (
                          <Button variant="secondary" size="sm" onClick={() => open({ kind: 'skip', request: item })}>
                            Skip approval
                          </Button>
                        )}
                      </>
                    }
                  />
                  <ul className="m-0 list-none p-0">
                    {item.approvers.map((approver) => (
                      <li key={approver.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-6 max-sm:px-4 py-2.5 last:border-b-0">
                        <PersonLine
                          person={{
                            id: approver.user.id,
                            displayName: approver.user.displayName,
                            detail: [
                              approver.escalatedAt ? 'Passed up the chain' : approverSlotLabels[approver.slot],
                              `Asked ${formatDate(approver.askedAt, true)}`,
                              !approver.active && 'Account inactive',
                            ].filter(Boolean).join(' · '),
                          }}
                        />
                        <Badge tone={approver.decision === 'APPROVED' ? 'success' : 'neutral'}>
                          {approver.decision === 'APPROVED' ? 'Approved' : 'No decision yet'}
                        </Badge>
                        {!item.blocked && !approver.decision && (
                          <Button variant="secondary" size="sm" className="max-sm:h-10 max-sm:w-full" onClick={() => open({ kind: 'approve', request: item, approverId: approver.id })}>
                            Approve for {approver.user.displayName}
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {!item.blocked && phone && (
                    <div className="border-t border-border px-4 py-3">
                      <Button variant="secondary" className="h-10 w-full" onClick={() => open({ kind: 'skip', request: item })}>
                        Skip approval
                      </Button>
                    </div>
                  )}
                  {item.blocked && (
                    <p className="m-0 border-t border-border bg-surface-2 px-6 max-sm:px-4 py-3 text-small text-muted-foreground">
                      {item.blocked === 'OWN_REQUEST' ? (
                        'This is your own request, so you can’t approve or skip it.'
                      ) : (
                        <>You’re an approver here. Give your own decision from <Link to="/approvals">Approvals</Link>.</>
                      )}
                    </p>
                  )}
                </TableCard>
              </li>
            ))}
          </ul>
        )}
        <Pagination page={resource.page} pageSize={resource.pageSize} total={resource.total} busy={resource.refreshing} onPageChange={resource.setPage} label="Waiting approval pages" className="rounded-lg border" />
      </div>
      {action && (
        <AdminDialog
          title={
            action.kind === 'skip'
              ? 'Skip approval?'
              : `Approve on behalf of ${action.request.approvers.find((a) => a.id === action.approverId)?.user.displayName ?? 'the approver'}?`
          }
          description={`#${action.request.ticketId} · ${action.request.title}`}
          submitLabel={action.kind === 'skip' ? 'Skip approval' : 'Approve on behalf'}
          missing={`Give a reason of at least ${ADMIN_APPROVAL_REASON_MIN} characters.`}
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
          <Notice tone="warning">
            {action.kind === 'skip'
              ? 'The request goes to support as if no approval were needed. The requester sees your name and reason in its history.'
              : action.request.rule === 'ALL'
                ? 'Every line manager must approve this request, so the others are still needed unless you approve for each of them.'
                : 'This decides the request: it goes to support now.'}
          </Notice>
          <ReasonField
            ariaLabel="Reason"
            value={reason}
            onChange={setReason}
            minLength={ADMIN_APPROVAL_REASON_MIN}
            hint={`At least ${ADMIN_APPROVAL_REASON_MIN} characters. Recorded in the audit log.`}
            placeholder="Approver is on leave until next month, confirmed with their manager"
          />
        </AdminDialog>
      )}
    </RefreshSurface>
  )
}
