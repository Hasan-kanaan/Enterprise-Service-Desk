import { useCallback, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Check, MessageCircleQuestion, X } from 'lucide-react'
import { toast } from 'sonner'
import { usePagedList } from '@/hooks/usePagedList'
import { useListFilters } from '@/hooks/useListFilters'
import { useResource } from '@/hooks/useResource'
import { ListContinuation } from '@/components/ListContinuation'
import { RefreshSurface } from '@/components/RefreshSurface'
import { EmptyState, ErrorState, LoadingState } from '@/components/TicketUI'
import { AnswerList } from '@/components/CategoryQuestions'
import { ApprovalQuestions, ApproverList } from '@/components/TicketApprovals'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import { downloadAttachment, FileUnavailableError } from '@/services/attachments.service'
import {
  APPROVAL_QUESTION_MAX,
  APPROVAL_QUESTION_MIN,
  APPROVER_DECLINE_MIN,
  askRequester,
  approvalRuleLabels,
  approvalStateLabels,
  approveRequest,
  declineRequest,
  getApproval,
  type ApprovalDetail,
  type ApprovalListItem,
  approvalStateLabel,
  skipText,
} from '@/services/approvals.service'
import { formatDate } from '@/types/ticketPresentation'

/** Requests the signed-in person was asked to approve, waiting ones first. */
export function ApprovalsPage() {
  const filters = useListFilters()
  const show = filters.get('show') === 'all' ? 'all' : 'pending'
  const resource = usePagedList<ApprovalListItem>('/approvals', { show })
  return (
    <RefreshSurface busy={!!(resource.loading && resource.items.length)}>
      <div className="ticket-workspace">
        <header className="page-heading">
          <div>
            <h1>Approvals</h1>
            <p className="muted">
              Requests from people who report to you. Support starts work once
              they are approved.
            </p>
          </div>
        </header>
        <section className="panel">
          <div className="ticket-tabs" aria-label="Approval filter">
            {(
              [
                ['pending', 'Waiting for you'],
                ['all', 'All'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                className={show === value ? 'selected' : ''}
                aria-pressed={show === value}
                onClick={() => filters.set('show', value === 'pending' ? '' : value)}
              >
                {label}
              </button>
            ))}
          </div>
          {resource.loading && !resource.items.length ? (
            <LoadingState label="Loading approvals..." />
          ) : resource.error && !resource.items.length ? (
            <ErrorState error={resource.error} onRetry={resource.reload} />
          ) : !resource.items.length ? (
            <EmptyState
              title={show === 'pending' ? 'Nothing waiting for you' : 'No approval requests yet'}
            >
              <p>When someone needs your approval, it appears here and you get a notification.</p>
            </EmptyState>
          ) : (
            <ul className="approval-list">
              {resource.items.map((item) => (
                <li key={item.id}>
                  <Link to={`/approvals/${item.ticketId}`}>
                    <strong>{item.title}</strong>
                  </Link>
                  <p className="small muted">
                    Request #{item.ticketId} · {item.category} · from{' '}
                    {item.requester.displayName} · asked{' '}
                    {formatDate(item.askedAt, true)}
                  </p>
                  <span className={`approval-state approval-${item.state.toLowerCase()}`}>
                    {item.state === 'PENDING' && item.myDecision
                      ? 'You approved · waiting for others'
                      : item.state === 'PENDING' && item.waitingForAnswer
                        ? "Waiting for the requester's answer"
                        : item.state === 'PENDING'
                        ? 'Waiting for your decision'
                        : approvalStateLabels[item.state]}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <ListContinuation resource={resource} />
        </section>
      </div>
    </RefreshSurface>
  )
}

const listOrAll = (value: 'ALL' | string[], all: string) =>
  value === 'ALL' ? all : value.length ? value.join(', ') : 'Not specified'

/** One request as its approver sees it: what was asked, never the support work. */
export function ApprovalPage() {
  const ticketId = Number(useParams().ticketId)
  const [revision, setRevision] = useState(0)
  const resource = useResource(
    useCallback(
      (signal: AbortSignal) => getApproval(ticketId, signal),
      [ticketId],
    ),
    revision,
  )
  const [result, setResult] = useState<ApprovalDetail>()
  const [mode, setMode] = useState<'approve' | 'decline' | 'ask' | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const data = result ?? resource.data

  if (resource.loading && !data) return <LoadingState label="Loading request..." variant="detail" />
  if (!data)
    return getApiStatus(resource.error) === 404 ? (
      <EmptyState title="Approval request not found">
        <p>It may not exist, or you weren't asked to approve it.</p>
      </EmptyState>
    ) : (
      <ErrorState error={resource.error} onRetry={resource.reload} />
    )
  const { ticket, approval } = data
  const decide = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !mode) return
    setBusy(true)
    setError(undefined)
    try {
      const next =
        mode === 'approve'
          ? await approveRequest(ticketId, text)
          : mode === 'ask'
            ? await askRequester(ticketId, text.trim())
            : await declineRequest(ticketId, text.trim())
      setResult(next)
      setMode(null)
      setText('')
      toast.success(
        mode === 'approve' ? 'Request approved' : mode === 'ask' ? 'Question sent to the requester' : 'Request declined',
      )
    } catch (failure) {
      setError(failure)
      if (getApiStatus(failure) === 409) {
        setResult(undefined)
        setRevision((value) => value + 1)
      }
    } finally {
      setBusy(false)
    }
  }
  const tooShort =
    (mode === 'decline' && text.trim().length < APPROVER_DECLINE_MIN) ||
    (mode === 'ask' && text.trim().length < APPROVAL_QUESTION_MIN)
  return (
    <RefreshSurface busy={!!(resource.loading && data)}>
      <div className="ticket-workspace ticket-detail">
        <Link className="back-link" to="/approvals">
          <ArrowLeft size={16} />
          Approvals
        </Link>
        <header className="page-heading ticket-detail-heading">
          <div>
            <div className="button-row">
              <p className="eyebrow">Request #{ticket.id}</p>
              <span className={`approval-state approval-${approval.state.toLowerCase()}`}>
                {approvalStateLabel(approval)}
              </span>
            </div>
            <h1>{ticket.title}</h1>
            <p className="muted">
              From {ticket.requester.displayName}
              {ticket.requester.jobTitle ? `, ${ticket.requester.jobTitle}` : ''}
              {ticket.requester.department ? ` (${ticket.requester.department})` : ''}
              {' · '}submitted {formatDate(ticket.submittedAt, true)}
            </p>
          </div>
        </header>
        {!!error && (
          <p className="form-error" role="alert">
            {getApiErrorMessage(error, 'Could not save your decision.')}
          </p>
        )}
        <div className="ticket-detail-grid">
          <div className="detail-main">
            <section className="panel">
              <h2>Request</h2>
              <div className="detail-body">
                <p className="description">{ticket.description}</p>
                {ticket.form && (
                  <div className="ticket-answers">
                    <h3>About this {ticket.category.name}</h3>
                    <AnswerList fields={ticket.form.fields} answers={ticket.form.answers} />
                  </div>
                )}
                <dl className="metadata-grid">
                  <div>
                    <dt>Category</dt>
                    <dd>{ticket.category.name}</dd>
                  </div>
                  <div>
                    <dt>Regions</dt>
                    <dd>{listOrAll(ticket.regions, 'All regions')}</dd>
                  </div>
                  <div>
                    <dt>Departments</dt>
                    <dd>{listOrAll(ticket.departments, 'All departments')}</dd>
                  </div>
                </dl>
                {ticket.attachments.length > 0 && (
                  <>
                    <h3>Attached files</h3>
                    <ul className="approval-files">
                      {ticket.attachments.map((file) => (
                        <li key={file.id}>
                          <button
                            className="text-button"
                            onClick={() =>
                              void downloadAttachment({
                                ...file,
                                createdAt: ticket.submittedAt,
                                deletedAt: null,
                              }).catch((failure: unknown) =>
                                failure instanceof FileUnavailableError
                                  ? toast(failure.message)
                                  : toast.error(getApiErrorMessage(failure, 'Could not download the file.')),
                              )
                            }
                          >
                            {file.filename ?? `File ${file.id}`}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </section>
            {data.canDecide && (
              <section className="panel detail-body">
                <h2>Your decision</h2>
                {mode === null ? (
                  <div className="button-row">
                    <button className="button" onClick={() => setMode('approve')}>
                      <Check size={16} aria-hidden="true" /> Approve
                    </button>
                    <button className="button secondary" onClick={() => setMode('decline')}>
                      <X size={16} aria-hidden="true" /> Decline
                    </button>
                    {data.canAsk && (
                      <button className="button secondary" onClick={() => setMode('ask')}>
                        <MessageCircleQuestion size={16} aria-hidden="true" /> Ask the requester
                      </button>
                    )}
                  </div>
                ) : (
                  <form onSubmit={(event) => void decide(event)}>
                    <label className="field">
                      <span>
                        {mode === 'approve'
                          ? 'Note for the other approvers (optional)'
                          : mode === 'ask'
                            ? 'Your question for the requester'
                            : 'Why are you declining? The requester sees this.'}
                      </span>
                      <textarea
                        value={text}
                        maxLength={mode === 'ask' ? APPROVAL_QUESTION_MAX : 2000}
                        rows={4}
                        required={mode !== 'approve'}
                        onChange={(event) => setText(event.target.value)}
                      />
                    </label>
                    {mode === 'decline' && (
                      <p className="small muted">
                        At least {APPROVER_DECLINE_MIN} characters. A declined request
                        is final; the requester can submit a new one.
                      </p>
                    )}
                    {mode === 'ask' && (
                      <p className="small muted">
                        At least {APPROVAL_QUESTION_MIN} characters. The request stays
                        waiting; your reminders pause until the requester answers.
                        You can still decide at any time.
                      </p>
                    )}
                    <div className="form-footer">
                      <button type="button" className="button secondary" disabled={busy} onClick={() => setMode(null)}>
                        Back
                      </button>
                      <button className="button" disabled={busy || tooShort}>
                        {busy
                          ? 'Saving...'
                          : mode === 'approve'
                            ? 'Approve request'
                            : mode === 'ask'
                              ? 'Send question'
                              : 'Decline request'}
                      </button>
                    </div>
                  </form>
                )}
              </section>
            )}
            {approval.questions.length > 0 && (
              <section className="panel detail-body">
                <h2>Questions to the requester</h2>
                <ApprovalQuestions questions={approval.questions} />
              </section>
            )}
          </div>
          <aside className="detail-aside" aria-label="Approvers">
            <section className="panel detail-body">
              <h2>Approvers</h2>
              <p className="small muted">{approvalRuleLabels[approval.rule]} must approve.</p>
              {approval.skipReason === 'ADMIN_SKIPPED' && (
                <p className="small">
                  {skipText({ ...approval, recordedBy: approval.skippedBy })}
                </p>
              )}
              <ApproverList approvers={approval.approvers} />
            </section>
          </aside>
        </div>
      </div>
    </RefreshSurface>
  )
}
