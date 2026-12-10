import { RefreshSurface } from '@/components/RefreshSurface'
import { useAppSelector } from '@/hooks/storeHooks'
import { TicketAttachments } from '@/components/Attachments'
import { useCallback, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { ArrowLeft, Check, Pencil, RotateCcw, X } from 'lucide-react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import {
  cancelTicket,
  closeTicket,
  getTicket,
  getTicketHistory,
  getTicketOptions,
  reopenTicket,
  replyToReopen,
  updateTicket,
} from '@/services/tickets.service'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import {
  canCancel,
  canReopen,
  cycleLabel,
  declineCategoryLabels,
  formatDate,
} from '@/types/ticketPresentation'
import { ErrorState, LoadingState, StatusBadge } from '@/components/TicketUI'
import { TicketForm } from '@/components/TicketForm'
import { TicketAnswers } from '@/components/TicketAnswers'
import { TicketHistory } from '@/components/TicketHistory'
import { TicketCommunication } from '@/components/TicketCommunication'
import { Modal } from '@/components/Modal'
import { TicketRatingPanel } from '@/components/TicketRatingPanel'
import { TicketWatchers } from '@/components/TicketWatchers'
import {
  PendingApprovalNotice,
  RequesterApprovalQuestions,
  TicketApprovals,
} from '@/components/TicketApprovals'
import { DuplicateNotice } from '@/components/TicketLinks'
import { ExpectedTimeNotice } from '@/components/ExpectedTime'
import type { NamedOption, TicketInput } from '@/types/tickets'
import { useTicketLive } from '@/hooks/useTicketLive'

type Action = 'cancel' | 'close' | 'reopen'

function ReplyToReopen({ ticketId, onReopened }: { ticketId: number; onReopened: () => void }) {
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!content.trim() || busy) return
    setBusy(true)
    try {
      await replyToReopen(ticketId, content.trim())
      toast.success('Reply sent and ticket reopened')
      setContent('')
      onReopened()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not reopen the ticket. Please try again.'))
      onReopened()
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="notice reply-to-reopen" onSubmit={submit}>
      <strong>Closed because we didn't hear back. Reply to reopen.</strong>
      <label className="field">
        <span>Your reply</span>
        <textarea
          aria-label="Reply to reopen"
          rows={3}
          maxLength={4000}
          value={content}
          onChange={(event) => setContent(event.target.value)}
          placeholder="Answer support's question or add the details they asked for"
        />
      </label>
      <div>
        <button type="submit" className="button" disabled={!content.trim() || busy}>
          {busy ? 'Sending…' : 'Send reply and reopen'}
        </button>
      </div>
    </form>
  )
}
export function EmployeeTicketPage() {
  const { ticketId } = useParams()
  const id = Number(ticketId)
  if (!Number.isSafeInteger(id) || id <= 0)
    return (
      <div className="panel empty-state">
        <h1>Ticket not found</h1>
        <Link className="button secondary" to="/tickets">
          My Requests
        </Link>
      </div>
    )
  return <TicketContent key={id} id={id} />
}
function TicketContent({ id }: { id: number }) {
  const user = useAppSelector((state) => state.auth.user)
  // Employees get live updates but never see who on support is viewing.
  const { liveKey } = useTicketLive(id)
  const ticketResource = useResource(
    useCallback((signal: AbortSignal) => getTicket(id, signal), [id]),
    0,
    liveKey,
  )
  const history = useResource(
    useCallback((signal: AbortSignal) => getTicketHistory(id, signal), [id]),
    0,
    liveKey,
  )
  const options = useResource(getTicketOptions)
  const [editing, setEditing] = useState(false)
  /** The ticket version the open edit form started from. */
  const [editVersion, setEditVersion] = useState<string>()
  const [action, setAction] = useState<Action | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [actionError, setActionError] = useState<unknown>()
  const [returnToIntake, setReturnToIntake] = useState(false)
  const ticket = ticketResource.data
  const reload = () => {
    setEditing(false)
    setAction(null)
    setError(undefined)
    setActionError(undefined)
    ticketResource.reload()
    history.reload()
    options.reload()
  }
  const save = async (input: TicketInput) => {
    setError(undefined)
    setBusy(true)
    try {
      await updateTicket(id, { ...input, expectedUpdatedAt: editVersion })
      toast.success('Ticket updated')
      reload()
    } catch (failure) {
      setError(failure)
      toast.error(getApiErrorMessage(failure, 'Could not save the ticket. Please try again.'))
    } finally {
      setBusy(false)
    }
  }
  const confirm = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy || (action === 'reopen' && !reason.trim())) return
    setBusy(true)
    setActionError(undefined)
    try {
      if (action === 'cancel') await cancelTicket(id)
      if (action === 'close') await closeTicket(id)
      const reopened =
        action === 'reopen'
          ? await reopenTicket(id, reason.trim(), returnToIntake)
          : null
      toast.success(
        reopened?.status === 'NEW'
          ? 'Ticket reopened and returned to the support queue'
          : action === 'reopen'
            ? 'Ticket reopened'
            : action === 'close'
              ? 'Ticket closed'
              : 'Ticket cancelled',
      )
      reload()
    } catch (failure) {
      setActionError(failure)
      toast.error(getApiErrorMessage(failure, 'Could not complete the ticket action.'))
    } finally {
      setBusy(false)
    }
  }
  if (ticketResource.loading && !ticketResource.data)
    return <LoadingState variant="detail" label="Loading your ticket..." />
  if (ticketResource.error || !ticket)
    return (
      <div className="ticket-workspace ticket-detail">
        <Link className="back-link" to="/tickets">
          <ArrowLeft size={16} />
          My Requests
        </Link>
        <div className="panel">
          <ErrorState
            title="Request unavailable"
            error={ticketResource.error}
            onRetry={ticketResource.reload}
          />
        </div>
      </div>
    )
  const names = (ids: number[], items?: NamedOption[]) =>
    ids
      .map(
        (value) =>
          items?.find((item) => item.id === value)?.name ?? 'Name unavailable',
      )
      .join(', ') || 'None selected'
  if (ticket.watching)
    return (
      <RefreshSurface busy={!!(ticketResource.loading && ticketResource.data)}><div className="ticket-workspace ticket-detail">
        <Link className="back-link" to="/tickets?state=following">
          <ArrowLeft size={16} />
          Following
        </Link>
        <header className="page-heading ticket-detail-heading">
          <div>
            <div className="button-row">
              <p className="eyebrow">Ticket #{ticket.id}</p>
              <StatusBadge status={ticket.status} />
            </div>
            <h1>{ticket.title}</h1>
            <p className="muted">Opened {formatDate(ticket.createdAt, true)}</p>
          </div>
        </header>
        <p className="notice" role="status">
          You're following this ticket. You can read it and you'll get its updates, but only the requester and
          support can change it or reply.
        </p>
        <div className="ticket-detail-grid">
          <div className="detail-main">
            <section className="panel">
              <h2>Request details</h2>
              <div className="detail-body">
                <p className="description">{ticket.description}</p>
                <TicketAnswers ticket={ticket} />
              </div>
            </section>
            {history.data && (
              <TicketCommunication
                refreshKey={ticketResource.revision}
                liveKey={liveKey}
                ticketId={id}
                requesterId={ticket.requesterId}
                cycles={history.data.cycles}
                onChanged={() => void ticketResource.refresh()}
              />
            )}
            <TicketAttachments ticketId={id} refreshKey={ticketResource.revision} liveKey={liveKey} />
          </div>
          <aside className="detail-aside" aria-label="Ticket details">
            <section className="panel detail-body">
              <h2>Who is handling it</h2>
              <dl className="metadata-grid">
                <div>
                  <dt>Team</dt>
                  <dd>{ticket.ownership.team?.name ?? 'Awaiting assignment'}</dd>
                </div>
                <div>
                  <dt>Primary agent</dt>
                  <dd>{ticket.ownership.agent?.displayName ?? 'Not assigned'}</dd>
                </div>
              </dl>
            </section>
            <TicketWatchers ticket={ticket} canManage={false} onChanged={reload} />
            <TicketApprovals approvals={ticket.approvals} />
          </aside>
        </div>
      </div></RefreshSurface>
    )
  if (ticket.requesterId !== user?.id)
    return <Navigate to={`/work/tickets/${id}`} replace />
  const initial: TicketInput = {
    title: ticket.title,
    description: ticket.description,
    categoryId: ticket.categoryId,
    tagIds: ticket.tagIds,
    allRegions: ticket.allRegions,
    allDepartments: ticket.allDepartments,
    affectedRegionIds: ticket.affectedRegionIds,
    affectedDepartmentIds: ticket.affectedDepartmentIds,
  }
  const openAction = (next: Action) => {
    setActionError(undefined)
    setReason('')
    setReturnToIntake(false)
    setAction(next)
  }
  const requesterEditable = ticket.status === 'NEW' || ticket.status === 'ASSIGNED'
  const workStarted = ['IN_PROGRESS', 'WAITING_FOR_EMPLOYEE', 'BLOCKED'].includes(ticket.status)
  const editWorkStarted = getApiStatus(error) === 409 && getApiErrorMessage(error, '').startsWith('Support work has started.')
  const conflict = getApiStatus(actionError) === 409
  const routingConflict =
    conflict && getApiErrorMessage(actionError, '').includes('returnToIntake')
  return (
    <RefreshSurface busy={!!(ticketResource.loading && ticketResource.data)}><div className="ticket-workspace ticket-detail">
      <Link className="back-link" to="/tickets">
        <ArrowLeft size={16} />
        My Requests
      </Link>
      <header className="page-heading ticket-detail-heading">
        <div>
          <div className="button-row">
            <p className="eyebrow">Request #{ticket.id}</p>
            <StatusBadge status={ticket.status} requester />
          </div>
          <h1>{ticket.title}</h1>
          <p className="muted">
            Opened {formatDate(ticket.createdAt, true)}{' '}
            <span aria-hidden="true">&#183;</span>{' '}
            {ticket.currentCycle
              ? cycleLabel(ticket.currentCycle)
              : 'History unavailable'}
          </p>
        </div>
      </header>
      {ticket.status === 'PENDING_APPROVAL' && (
        <>
          <PendingApprovalNotice approvals={ticket.approvals} />
          <RequesterApprovalQuestions ticketId={ticket.id} approvals={ticket.approvals} onAnswered={reload} />
        </>
      )}
      {ticket.status === 'RESOLVED' && (
        <div className="notice success">
          <Check size={20} />
          <div>
            <strong>Your request has been resolved.</strong>
            <p>
              Review the result below. Close the ticket if it is fixed, or
              reopen it if you still need help. You can also{' '}
              <a href="#ticket-rating-heading">rate your experience</a>.
            </p>
            {ticket.autoCloseAt && (
              <p>
                Eligible for automatic closure on{' '}
                {formatDate(ticket.autoCloseAt, true)}. Closes on the next
                scheduled check unless reopened or closed earlier.
              </p>
            )}
          </div>
        </div>
      )}
      {ticket.status === 'DECLINED' && ticket.currentCycle && (
        <div className="notice declined-notice" role="status">
          <strong>
            {ticket.currentCycle.declineSource === 'APPROVER' ? 'Declined at approval' : 'Declined'}
            {ticket.currentCycle.endedBy ? ` by ${ticket.currentCycle.endedBy.displayName}` : ''} on{' '}
            {formatDate(ticket.currentCycle.endedAt)}
            {ticket.currentCycle.declineCategory
              ? `: ${declineCategoryLabels[ticket.currentCycle.declineCategory]}`
              : ''}
          </strong>
          {ticket.currentCycle.declineReason && (
            <p className="declined-reason">{ticket.currentCycle.declineReason}</p>
          )}
          <p>
            A declined request can't be reopened, and its conversation is closed. If you
            still need help, raise a new request.
          </p>
          <Link
            className="button secondary"
            to={`/tickets/new?title=${encodeURIComponent(ticket.title)}`}
          >
            Raise a new request
          </Link>
        </div>
      )}
      {ticket.status === 'CANCELLED' && (
        <div className="notice">
          This ticket was cancelled. Its history is preserved, and it cannot be
          edited or reopened.
        </div>
      )}
      {ticket.status === 'CLOSED' &&
        (ticket.currentCycle?.closeSource === 'NO_RESPONSE' ? (
          <ReplyToReopen ticketId={id} onReopened={reload} />
        ) : ticket.currentCycle?.closeSource === 'DUPLICATE' ? (
          <DuplicateNotice ticketId={id} liveKey={liveKey} />
        ) : (
          <div className="notice">
            This request is closed. If the issue returns, you can reopen it with a
            reason.
          </div>
        ))}
      <ExpectedTimeNotice sla={ticket.sla?.current} status={ticket.status} />
      {ticket.status === 'WAITING_FOR_EMPLOYEE' && (
        <div className="notice warning" role="status">
          Support is waiting for your input. Send a new message in the
          conversation below to resume work. Our time to resolve this is
          paused until you reply.
          {ticket.waitingCloseAt && (
            <>
              {' '}If we don't hear back by{' '}
              {formatDate(ticket.waitingCloseAt, true)}, this ticket will close
              automatically.
            </>
          )}
        </div>
      )}
      <nav className="detail-jumps" aria-label="Request sections">
        <a href="#ticket-conversation">Conversation</a>
        <a href="#ticket-information">Details &amp; actions</a>
      </nav>
      <div className="ticket-detail-grid">
        <div className="detail-main">
          <section className="panel">
            <div className="list-heading">
              <h2>{editing ? 'Edit request' : 'Request details'}</h2>
              {requesterEditable && !editing && (
                <button
                  className="text-button"
                  disabled={!options.data}
                  onClick={() => {
                    setEditVersion(ticket.updatedAt)
                    setEditing(true)
                  }}
                >
                  <Pencil size={15} />
                  Edit details
                </button>
              )}
            </div>
            {workStarted && <p className="notice">Support work has started. Add new information in the <a href="#ticket-conversation">conversation</a> so the support team can see the update.</p>}
            {editWorkStarted && <div className="notice warning" role="alert">Support work has started. Add new information in the <a href="#ticket-conversation">conversation</a> so the support team can see the update. Copy any unsaved changes before reloading.</div>}
            {!!error && (
              <ErrorState
                error={error}
                onRetry={getApiStatus(error) === 409 ? reload : undefined}
                message="We could not confirm the update. Refresh this ticket before trying again."
              />
            )}
            {editing && options.data ? (
              <TicketForm
                existingReferences={ticket}
                existingForm={ticket.form}
                key={ticket.updatedAt}
                initial={initial}
                options={options.data}
                onSave={save}
                onCancel={() => {
                  setEditing(false)
                  setError(undefined)
                }}
                submitLabel="Save changes"
                locked={getApiStatus(error) === 409}
              />
            ) : (
              <div className="detail-body">
                <p className="description">{ticket.description}</p>
                <TicketAnswers ticket={ticket} />
                {!!options.error && (
                  <ErrorState
                    error={options.error}
                    onRetry={options.reload}
                    message="Category and scope names could not be loaded."
                  />
                )}
              </div>
            )}
          </section>
          {(ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') && (
            <TicketRatingPanel ticketId={id} refreshKey={ticketResource.revision} liveKey={liveKey} />
          )}
          {history.data && (
            <TicketCommunication
              refreshKey={ticketResource.revision}
              liveKey={liveKey}
              ticketId={id}
              requesterId={ticket.requesterId}
              cycles={history.data.cycles}
              onChanged={() => void ticketResource.refresh()}
            />
          )}
          <TicketAttachments ticketId={id} refreshKey={ticketResource.revision} liveKey={liveKey} />
          <section className="panel">
            <div className="list-heading">
              <h2>Work history</h2>
            </div>
            {history.loading && !history.data ? (
              <LoadingState label="Loading history..." />
            ) : history.error ? (
              <ErrorState error={history.error} onRetry={history.reload} />
            ) : (
              history.data && <TicketHistory history={history.data} />
            )}
          </section>
        </div>
        <aside id="ticket-information" className="detail-aside" aria-label="Ticket details">
          <TicketWatchers ticket={ticket} canManage onChanged={reload} />
          <TicketApprovals approvals={ticket.approvals} viewer="requester" />
          <section className="panel detail-body">
            <h2>Request information</h2>
            <dl className="metadata-grid">
              <div>
                <dt>Category</dt>
                <dd>
                  {ticket.category?.name ??
                    options.data?.categories.find(
                      (item) => item.id === ticket.categoryId,
                    )?.name ??
                    'Name unavailable'}
                </dd>
              </div>
              <div>
                <dt>Priority</dt>
                <dd className="capitalize">{ticket.priority.toLowerCase()}</dd>
              </div>
              <div>
                <dt>Affected regions</dt>
                <dd>
                  {ticket.allRegions
                    ? 'All regions'
                    : names(
                        ticket.affectedRegionIds,
                        ticket.affectedRegions ?? options.data?.regions,
                      )}
                </dd>
              </div>
              <div>
                <dt>Affected departments</dt>
                <dd>
                  {ticket.allDepartments
                    ? 'All departments'
                    : names(
                        ticket.affectedDepartmentIds,
                        ticket.affectedDepartments ?? options.data?.departments,
                      )}
                </dd>
              </div>
              {ticket.tagIds.length > 0 && (
                <div>
                  <dt>Tags</dt>
                  <dd>
                    {names(ticket.tagIds, ticket.tags ?? options.data?.tags)}
                  </dd>
                </div>
              )}
            </dl>
          </section>
          <section className="panel detail-body">
            <p className="eyebrow">Your support team</p>
            <dl className="owner-list">
              <div>
                <dt>Responsible manager</dt>
                <dd>
                  {ticket.ownership.manager?.displayName ??
                    'Awaiting assignment'}
                </dd>
              </div>
              <div>
                <dt>Team</dt>
                <dd>{ticket.ownership.team?.name ?? 'Awaiting assignment'}</dd>
              </div>
              <div>
                <dt>Primary agent</dt>
                <dd>
                  {ticket.ownership.agent?.displayName ??
                    'Not assigned'}
                </dd>
              </div>
            </dl>
            <p className="quiet-note">
              {ticket.status === 'NEW' && !ticket.assignedManagerId
                ? 'Your request is in the shared support queue.'
                : 'The support team coordinates assignments for your request.'}
            </p>
          </section>
          <section className="panel detail-body">
            <h2>Next steps</h2>
            <div className="ticket-actions">
              {ticket.status === 'RESOLVED' && (
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() => openAction('close')}
                >
                  <Check size={16} />
                  Close ticket
                </button>
              )}
              {canReopen(ticket.status) && (
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() => openAction('reopen')}
                >
                  <RotateCcw size={16} />
                  Reopen ticket
                </button>
              )}
              {canCancel(ticket.status) && (
                <button
                  className="button danger-outline"
                  disabled={busy}
                  onClick={() => openAction('cancel')}
                >
                  <X size={16} />
                  Cancel ticket
                </button>
              )}
              {!canReopen(ticket.status) && !canCancel(ticket.status) && (
                <p className="muted small">
                  {ticket.status === 'CANCELLED' || ticket.status === 'DECLINED'
                    ? 'Need help with a new issue?'
                    : 'Work is underway. You can review updates in the history below.'}
                </p>
              )}
              {ticket.status === 'CANCELLED' && (
                <Link className="button secondary" to="/tickets/new">
                  Create a new ticket
                </Link>
              )}
            </div>
          </section>
        </aside>
      </div>
      {action && (
        <Modal
          title={
            action === 'cancel'
              ? 'Cancel this ticket?'
              : action === 'close'
                ? 'Is the issue resolved?'
                : 'Reopen your ticket'
          }
          busy={busy}
          onClose={() => setAction(null)}
        >
          <form onSubmit={confirm}>
            <p className="muted">
              {action === 'cancel'
                ? 'Cancellation is permanent. Your request and its history will be kept, but this ticket cannot be reopened.'
                : action === 'close'
                  ? 'Confirm that the solution worked. You can reopen this ticket later if the issue returns.'
                  : 'Tell the support team what happened. Your previous work history will be preserved.'}
            </p>
            {action === 'reopen' && (
              <label className="field" htmlFor="reopen-reason">
                Reason for reopening
                <textarea
                  id="reopen-reason"
                  required
                  maxLength={2000}
                  rows={4}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  disabled={busy}
                  placeholder="What still is not working?"
                />
                <span className="muted small">
                  Visible to you and the support team.
                </span>
              </label>
            )}
            {!!actionError &&
              (routingConflict ? (
                <div className="notice warning" role="alert">
                  <p>
                    The previous assignment is no longer available. This ticket
                    can return to the support queue for a fresh assignment.
                  </p>
                  <label className="check-option">
                    <input
                      type="checkbox"
                      checked={returnToIntake}
                      onChange={(event) =>
                        setReturnToIntake(event.target.checked)
                      }
                    />
                    Return to the support queue
                  </label>
                </div>
              ) : (
                <ErrorState
                  error={actionError}
                  onRetry={conflict ? reload : undefined}
                  message="We could not confirm the change. Refresh this ticket before trying again."
                />
              ))}
            <div className="form-footer">
              <button
                className="button secondary"
                type="button"
                disabled={busy}
                onClick={() => setAction(null)}
              >
                Keep ticket
              </button>
              <button
                className={`button ${action === 'cancel' ? 'danger' : 'primary'}`}
                disabled={
                  busy ||
                  (action === 'reopen' && !reason.trim()) ||
                  (conflict && !(routingConflict && returnToIntake))
                }
                type="submit"
              >
                {busy
                  ? 'Saving...'
                  : action === 'cancel'
                    ? 'Confirm cancellation'
                    : action === 'close'
                      ? 'Confirm closure'
                      : 'Confirm reopening'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div></RefreshSurface>
  )
}
