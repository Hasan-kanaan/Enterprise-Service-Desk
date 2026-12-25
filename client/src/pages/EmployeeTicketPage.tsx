import { REOPEN_REASON_MIN } from '@/lib/ticket-rules'
import { RefreshSurface } from '@/components/RefreshSurface'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useAppSelector } from '@/hooks/storeHooks'
import { TicketAttachments } from '@/components/Attachments'
import { useCallback, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { Check, RotateCcw, SearchX } from 'lucide-react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import {
  cancelTicket,
  closeTicket,
  getTicket,
  getTicketChanges,
  getTicketHistory,
  getTicketOptions,
  reopenTicket,
  replyToReopen,
  updateTicket,
} from '@/services/tickets.service'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import { canCancel, declineCategoryLabels, formatDate, statusLabels } from '@/types/ticketPresentation'
import { requesterStatus } from '@/lib/ticket-assignee'
import { ErrorState, LoadingState, StatusBadge, PriorityBadge } from '@/components/TicketUI'
import { TicketForm } from '@/components/TicketForm'
import { TicketAnswers } from '@/components/TicketAnswers'
import { TicketHistory } from '@/components/TicketHistory'
import { TicketCommunication } from '@/components/TicketCommunication'
import { CurrentNotice } from '@/components/CurrentNotice'
import { OperationDialog } from '@/components/OperationDialog'
import { TicketRatingPanel } from '@/components/TicketRatingPanel'
import { FollowersCard } from '@/components/TicketWatchers'
import { RequesterApprovalQuestions, TicketApprovals } from '@/components/TicketApprovals'
import { ExpectedTimeNotice } from '@/components/ExpectedTime'
import type { TicketEdit } from '@/lib/ticket-edits'
import { TicketChanges } from '@/components/TicketChanges'
import { editableValues, isFieldConflict } from '@/services/ticketEdits.service'
import type { NamedOption, TicketDetail, TicketOptions } from '@/types/tickets'
import { useTicketLive } from '@/hooks/useTicketLive'
import { BackLink } from '@/components/patterns/BackLink'
import { ConfirmText } from '@/components/patterns/ConfirmText'
import { DetailCard, Disclosure, Fact, Facts } from '@/components/patterns/DetailCard'
import { EmptyState } from '@/components/patterns/EmptyState'
import { Notice } from '@/components/patterns/Notice'
import { PageHeader } from '@/components/patterns/PageHeader'
import { ReasonField } from '@/components/patterns/ReasonField'

type Action = 'cancel' | 'close' | 'reopen'

const names = (ids: number[], items?: NamedOption[]) =>
  ids.map((value) => items?.find((item) => item.id === value)?.name ?? 'Name unavailable').join(', ')

function ReplyToReopen({ ticketId, onReopened }: { ticketId: number; onReopened: () => void }) {
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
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
    <DetailCard title="Closed because we didn’t hear back" titleId="reply-to-reopen" className="reply-to-reopen border-warning/50">
      <form className="grid gap-3" onSubmit={submit}>
        <p className="m-0 text-small text-muted-foreground">Still need help? Reply and the ticket opens again.</p>
        <textarea
          aria-label="Reply to reopen"
          className="min-h-20 w-full rounded-md border border-input bg-surface-2 px-3 py-2 text-body text-foreground outline-none placeholder:text-placeholder focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          rows={3}
          maxLength={4000}
          value={content}
          onChange={(event) => setContent(event.target.value)}
          placeholder="Answer support’s question or add the details they asked for"
        />
        <Button className="justify-self-end" type="submit" disabled={!content.trim() || busy}>
          {busy ? 'Sending…' : 'Send reply and reopen'}
        </Button>
      </form>
    </DetailCard>
  )
}

export function EmployeeTicketPage() {
  const { ticketId } = useParams()
  const id = Number(ticketId)
  if (!Number.isSafeInteger(id) || id <= 0)
    return (
      <Card>
        <EmptyState
          icon={SearchX}
          title="Ticket not found"
          description="Check the number in the address."
          action={<Button asChild variant="secondary"><Link to="/tickets">My requests</Link></Button>}
        />
      </Card>
    )
  return <TicketContent key={id} id={id} />
}

function NextStep({ ticket, onAction, busy, refreshKey, liveKey, onReload }: {
  ticket: TicketDetail
  onAction: (action: Action) => void
  busy: boolean
  refreshKey: number
  liveKey: number
  onReload: () => void
}) {
  const cycle = ticket.currentCycle
  const rating = <TicketRatingPanel ticketId={ticket.id} refreshKey={refreshKey} liveKey={liveKey} />
  switch (ticket.status) {
    case 'PENDING_APPROVAL': {
      const pending = ticket.approvals?.find((approval) => approval.state === 'PENDING')
      const waitingOn = (pending?.approvers ?? []).filter((approver) => !approver.decision).map((approver) => approver.user.displayName)
      return (
        <>
          <Notice tone="warning" role="status" title={`Waiting for approval${waitingOn.length ? ` from ${waitingOn.join(', ')}` : ''}.`}>
            {pending?.rule === 'ALL' && pending.approvers.length > 1 && 'Everyone asked must approve. '}
            Support starts once it is approved. Until then it can’t be changed. If something is wrong, cancel it and send a new request.
          </Notice>
          <RequesterApprovalQuestions ticketId={ticket.id} approvals={ticket.approvals} onAnswered={onReload} />
        </>
      )
    }
    case 'WAITING_FOR_EMPLOYEE':
    case 'BLOCKED':
      return <CurrentNotice ticket={ticket} viewer="requester" />
    case 'RESOLVED':
      return (
        <DetailCard title="Your request has been resolved" titleId="ticket-resolved" className="ticket-resolved border-success/40">
          {cycle?.resolutionSummary && (
            <p className="m-0 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{cycle.resolutionSummary}</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="grid gap-0.5 text-small">
              <strong className="font-medium">Is it fixed?</strong>
              {ticket.autoCloseAt && (
                <span className="text-caption text-muted-foreground">It closes automatically after {formatDate(ticket.autoCloseAt, true)}.</span>
              )}
            </span>
            <span className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>*]:min-h-11 max-sm:[&>*]:flex-1">
              <Button variant="secondary" disabled={busy} onClick={() => onAction('reopen')}>
                <RotateCcw aria-hidden="true" />Still broken
              </Button>
              <Button disabled={busy} onClick={() => onAction('close')}>
                <Check aria-hidden="true" />Yes, close it
              </Button>
            </span>
          </div>
          {rating}
        </DetailCard>
      )
    case 'CLOSED': {
      if (cycle?.closeSource === 'NO_RESPONSE') return <><ReplyToReopen ticketId={ticket.id} onReopened={onReload} /><Rated>{rating}</Rated></>
      return (
        <DetailCard
          title="This request is closed"
          titleId="ticket-closed"
          className="ticket-closed"
          actions={
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => onAction('reopen')}>
              <RotateCcw aria-hidden="true" />Reopen ticket
            </Button>
          }
        >
          <p className="m-0 text-small text-muted-foreground">
            If the problem comes back, reopen it and say what happened.
          </p>
          {cycle?.resolutionSummary && (
            <p className="m-0 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{cycle.resolutionSummary}</p>
          )}
          {rating}
        </DetailCard>
      )
    }
    case 'DECLINED':
      return (
        <DetailCard
          title={cycle?.declineSource === 'APPROVER' ? 'Declined at approval' : 'Declined'}
          titleId="ticket-declined"
          className="declined-notice border-danger/40"
          actions={
            <Button asChild variant="secondary" size="sm">
              <Link to={`/tickets/new?title=${encodeURIComponent(ticket.title)}`}>Raise a new request</Link>
            </Button>
          }
        >
          {cycle?.declineReason && (
            <p className="declined-reason m-0 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{cycle.declineReason}</p>
          )}
          <p className="m-0 text-caption text-muted-foreground">
            {cycle?.declineCategory ? `${declineCategoryLabels[cycle.declineCategory]} · ` : ''}
            {cycle?.endedBy ? `${cycle.endedBy.displayName}, ` : ''}{cycle && formatDate(cycle.endedAt)}. It can’t be reopened.
          </p>
        </DetailCard>
      )
    case 'CANCELLED':
      return (
        <Notice action={<Button asChild variant="secondary" size="sm"><Link to="/tickets/new">New request</Link></Button>}>
          You cancelled this request. It can’t be edited or reopened.
        </Notice>
      )
    default:
      return <ExpectedTimeNotice sla={ticket.sla?.current} status={ticket.status} />
  }
}

function Rated({ children }: { children: ReactNode }) {
  return <Card className="px-6 max-sm:px-4 py-5 empty:hidden [&_.rating-panel]:border-0 [&_.rating-panel]:pt-0">{children}</Card>
}

function TicketContent({ id }: { id: number }) {
  const user = useAppSelector((state) => state.auth.user)
  const { liveKey } = useTicketLive(id)
  const ticketResource = useResource(useCallback((signal: AbortSignal) => getTicket(id, signal), [id]), 0, liveKey)
  const history = useResource(useCallback((signal: AbortSignal) => getTicketHistory(id, signal), [id]), 0, liveKey)
  const options = useResource(getTicketOptions)
  const changes = useResource(useCallback((signal: AbortSignal) => getTicketChanges(id, signal), [id]), 0, liveKey)
  const [editing, setEditing] = useState(false)
  const [action, setAction] = useState<Action | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [kept, setKept] = useState(ticketResource.data)
  if (ticketResource.data && ticketResource.data !== kept) setKept(ticketResource.data)
  const ticket =
    ticketResource.data ??
    (editing && ![403, 404].includes(getApiStatus(ticketResource.error) ?? 0) ? kept : undefined)
  const latest = useMemo(() => ticket && editableValues(ticket), [ticket])
  const reload = () => {
    setEditing(false)
    setAction(null)
    setError(undefined)
    ticketResource.reload()
    history.reload()
    options.reload()
    changes.reload()
  }
  const save = async (edit: TicketEdit) => {
    setError(undefined)
    setBusy(true)
    try {
      await updateTicket(id, edit)
      toast.success('Ticket updated')
      reload()
    } catch (failure) {
      if (isFieldConflict(failure)) {
        toast.warning(getApiErrorMessage(failure, ''))
        void changes.refresh()
        await ticketResource.refresh()
        return
      }
      setError(failure)
      toast.error(getApiErrorMessage(failure, 'Could not save the ticket. Please try again.'))
    } finally {
      setBusy(false)
    }
  }
  if (ticketResource.loading && !ticket) return <LoadingState variant="detail" label="Loading your ticket..." />
  if (!ticket || !latest)
    return (
      <div className="grid gap-6">
        <BackLink to="/tickets">My requests</BackLink>
        <Card className="p-6">
          <ErrorState title="Request unavailable" error={ticketResource.error} onRetry={ticketResource.reload} />
        </Card>
      </div>
    )
  const following = !!ticket.watching
  if (!following && ticket.requesterId !== user?.id) return <Navigate to={`/work/tickets/${id}`} replace />
  const editable = !following && (ticket.status === 'NEW' || ticket.status === 'ASSIGNED')
  const workStarted = ['IN_PROGRESS', 'WAITING_FOR_EMPLOYEE', 'BLOCKED'].includes(ticket.status)
  const editWorkStarted =
    getApiStatus(error) === 409 && getApiErrorMessage(error, '').startsWith('Support work has started.')
  const watchers = ticket.watchers?.length ?? 0
  const closedNow = ['RESOLVED', 'CLOSED', 'CANCELLED', 'DECLINED'].includes(ticket.status)
  return (
    <RefreshSurface busy={!!(ticketResource.loading && ticketResource.data)}>
      <div className="ticket-detail grid gap-6 max-sm:gap-4">
        <div className="grid gap-4">
          <BackLink to={following ? '/tickets?state=following' : '/tickets'}>{following ? 'Following' : 'My requests'}</BackLink>
          <PageHeader
            title={ticket.title}
            description={
              <span className="flex flex-wrap items-center gap-2">
                <StatusBadge status={requesterStatus(ticket)} requester={!following} />
                <span>#{ticket.id} · Opened {formatDate(ticket.createdAt, true)}</span>
              </span>
            }
            actions={
              !following && canCancel(ticket.status) && (
                <Button variant="secondary" disabled={busy} onClick={() => setAction('cancel')}>Cancel ticket</Button>
              )
            }
          />
        </div>
        <div className="grid gap-4 empty:hidden">
          {ticket.handledTogether && (
            <Notice tone="info" role="status" className="handled-together">
              Support is handling {following ? 'it' : 'this'} together with another request. Status: {ticket.handledTogether.status === 'WAITING_FOR_EMPLOYEE' ? 'Waiting for an answer' : statusLabels[ticket.handledTogether.status]}.
            </Notice>
          )}
          {following ? (
            <Notice role="status">
              You’re following this ticket. You can read it and get its updates. Only the requester and support can change it or reply.
            </Notice>
          ) : ticket.handledTogether ? null : (
            <NextStep ticket={ticket} busy={busy} onAction={setAction} refreshKey={ticketResource.revision} liveKey={liveKey} onReload={reload} />
          )}
          {following && <CurrentNotice ticket={ticket} viewer="follower" />}
        </div>
        <div className="grid items-start gap-6 max-sm:gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid min-w-0 gap-5 max-sm:gap-4">
            {history.data && ticket.status !== 'PENDING_APPROVAL' && (
              <TicketCommunication
                refreshKey={ticketResource.revision}
                liveKey={liveKey}
                ticketId={id}
                requesterId={ticket.requesterId}
                audience={watchers ? `Support and ${watchers} follower${watchers === 1 ? '' : 's'}` : 'Support'}
                readOnlyText={
                  following
                    ? 'Only the requester and support can reply.'
                    : closedNow
                      ? `This ticket is ${ticket.status.toLowerCase()}, so nobody can reply.`
                      : undefined
                }
                cycles={history.data.cycles}
                onChanged={() => void ticketResource.refresh()}
              />
            )}
            {!!error && !editWorkStarted && (
              <ErrorState
                error={error}
                onRetry={getApiStatus(error) === 409 ? reload : undefined}
                message="We could not confirm the update. Refresh this ticket before trying again."
              />
            )}
            {editWorkStarted && (
              <Notice tone="warning" role="alert">
                Support work has started, so this can’t be edited any more. Copy your text and send it in the{' '}
                <a href="#ticket-conversation">conversation</a>.
              </Notice>
            )}
            {editing && options.data ? (
              <TicketForm
                existingReferences={ticket}
                existingForm={ticket.form}
                initial={latest}
                latest={latest}
                changes={changes.data?.items}
                options={options.data}
                onSaveChanges={save}
                onCancel={() => {
                  setEditing(false)
                  setError(undefined)
                }}
                submitLabel="Save changes"
                locked={!editable || getApiStatus(error) === 409}
              />
            ) : (
              <DetailCard
                title={following ? 'Request' : 'Your request'}
                titleId="ticket-request"
                actions={
                  editable && (
                    <Button
                      variant="link"
                      disabled={!options.data}
                      onClick={() => {
                        setError(undefined)
                        setEditing(true)
                      }}
                    >
                      Edit details
                    </Button>
                  )
                }
              >
                {workStarted && !following && (
                  <p className="m-0 text-caption text-muted-foreground">
                    Support work has started. Add anything new in the <a href="#ticket-conversation">conversation</a>.
                  </p>
                )}
                <p className="description m-0 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{ticket.description}</p>
                <TicketAnswers ticket={ticket} />
                <TicketAttachments ticketId={id} refreshKey={ticketResource.revision} liveKey={liveKey} />
              </DetailCard>
            )}
            <Card className="min-w-0 divide-y divide-border overflow-hidden">
              <Disclosure title="History" titleId="ticket-history">
                {history.loading && !history.data ? (
                  <LoadingState label="Loading history..." />
                ) : history.error ? (
                  <ErrorState error={history.error} onRetry={history.reload} />
                ) : (
                  history.data && <TicketHistory history={history.data} />
                )}
              </Disclosure>
              {changes.data && <TicketChanges ticketId={id} changes={changes.data} />}
            </Card>
          </div>
          <aside id="ticket-information" className="detail-aside grid min-w-0 gap-5 max-sm:gap-4" aria-label="Ticket details">
            <DetailCard title={following ? 'Who is handling it' : 'Who is helping you'} titleId="ticket-helpers" tight>
              {ticket.status === 'PENDING_APPROVAL' ? (
                <p className="m-0 text-small text-muted-foreground">Support starts once it is approved.</p>
              ) : ticket.handledTogether && !ticket.ownership.agent ? (
                <p className="m-0 text-small text-muted-foreground">Support is handling it together with another request.</p>
              ) : ticket.status === 'NEW' && !ticket.ownership.agent ? (
                <p className="m-0 text-small text-muted-foreground [overflow-wrap:anywhere]">
                  {following ? 'This request' : 'Your request'}{' '}
                  {ticket.ownership.team ? `is with ${ticket.ownership.team.name}` : 'is in the support queue'}. Someone picks it up soon.
                </p>
              ) : (
                <Facts>
                  <Fact label="Team">{ticket.ownership.team?.name}</Fact>
                  <Fact label="Agent">{ticket.ownership.agent?.displayName}</Fact>
                </Facts>
              )}
            </DetailCard>
            {!following && <TicketFacts ticket={ticket} options={options.data} error={options.error} onRetry={options.reload} />}
            <TicketApprovals approvals={ticket.approvals} viewer={following ? 'approver' : 'requester'} />
            <FollowersCard ticket={ticket} canManage={!following} onChanged={reload} />
          </aside>
        </div>
        {action && <ActionDialog action={action} ticket={ticket} onClose={() => setAction(null)} onDone={reload} />}
      </div>
    </RefreshSurface>
  )
}

function TicketFacts({ ticket, options, error, onRetry }: { ticket: TicketDetail; options?: TicketOptions; error: unknown; onRetry: () => void }) {
  const tags = names(ticket.tagIds ?? [], ticket.tags ?? options?.tags)
  return (
    <DetailCard title="Details" titleId="ticket-details" tight>
      <Facts>
        <Fact label="Category">
          {ticket.category?.name ?? options?.categories.find((item) => item.id === ticket.categoryId)?.name ?? 'Name unavailable'}
        </Fact>
        <Fact label="Priority"><PriorityBadge priority={ticket.priority} /></Fact>
        <Fact label="Regions">
          {ticket.allRegions ? 'All regions' : names(ticket.affectedRegionIds, ticket.affectedRegions ?? options?.regions)}
        </Fact>
        <Fact label="Departments">
          {ticket.allDepartments ? 'All departments' : names(ticket.affectedDepartmentIds, ticket.affectedDepartments ?? options?.departments)}
        </Fact>
        {tags && <Fact label="Tags">{tags}</Fact>}
      </Facts>
      {!!error && <ErrorState error={error} onRetry={onRetry} message="Some names could not be loaded." />}
    </DetailCard>
  )
}

function ActionDialog({ action, ticket, onClose, onDone }: { action: Action; ticket: TicketDetail; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const about = `#${ticket.id} · ${ticket.title}`
  if (action === 'cancel')
    return (
      <OperationDialog
        size="confirm"
        destructive
        title="Cancel this ticket?"
        cancelLabel="Keep ticket"
        submitLabel="Cancel ticket"
        busyLabel="Cancelling…"
        onClose={onClose}
        onReload={onDone}
        submit={() => cancelTicket(ticket.id)}
        onDone={() => {
          toast.success('Ticket cancelled')
          onDone()
        }}
      >
        <ConfirmText>It can’t be reopened after that. Your request and its history are kept.</ConfirmText>
      </OperationDialog>
    )
  if (action === 'close')
    return (
      <OperationDialog
        size="confirm"
        title="Close this ticket?"
        submitLabel="Close ticket"
        busyLabel="Closing…"
        onClose={onClose}
        onReload={onDone}
        submit={() => closeTicket(ticket.id)}
        onDone={() => {
          toast.success('Ticket closed')
          onDone()
        }}
      >
        <ConfirmText>You can reopen it later if the problem comes back.</ConfirmText>
      </OperationDialog>
    )
  return (
    <ReopenTicketDialog
      about={about}
      ticketId={ticket.id}
      reason={reason}
      onReason={setReason}
      onClose={onClose}
      onDone={onDone}
    />
  )
}

function ReopenTicketDialog({ about, ticketId, reason, onReason, onClose, onDone }: {
  about: string
  ticketId: number
  reason: string
  onReason: (value: string) => void
  onClose: () => void
  onDone: () => void
}) {
  return (
    <OperationDialog
      title="Reopen your ticket"
      description={about}
      submitLabel="Reopen ticket"
      busyLabel="Reopening…"
      valid={reason.trim().length >= REOPEN_REASON_MIN}
      missing="Say what is still wrong."
      onClose={onClose}
      onReload={onDone}
      submit={async () => {
        const reopened = await reopenTicket(ticketId, reason.trim())
        toast.success(reopened.status === 'NEW' ? 'Ticket reopened. Someone picks it up soon.' : 'Ticket reopened')
      }}
      onDone={onDone}
    >
      <ReasonField
        label="What is still wrong?"
        ariaLabel="Reason for reopening"
        hint={`At least ${REOPEN_REASON_MIN} characters. Support sees this.`}
        rows={4}
        maxLength={2000}
        value={reason}
        onChange={onReason}
      />
    </OperationDialog>
  )
}
