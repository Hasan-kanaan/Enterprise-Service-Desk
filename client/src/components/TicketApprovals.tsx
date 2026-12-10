import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { getApiErrorMessage } from '@/services/api'
import {
  APPROVAL_QUESTION_MAX,
  APPROVAL_QUESTION_MIN,
  answerApprovalQuestion,
  isOpenQuestion,
  type ApprovalQuestion,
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

/** Questions approvers asked the requester, with the answers. */
export function ApprovalQuestions({
  questions,
  viewer = 'approver',
}: {
  questions: ApprovalQuestion[] | undefined
  viewer?: 'approver' | 'requester'
}) {
  if (!questions?.length) return null
  return (
    <ul className="approval-questions">
      {questions.map((question) => (
        <li key={question.id}>
          <p className="small muted">
            Question from {question.askedBy.displayName}, {formatDate(question.askedAt, true)}
          </p>
          <p className="description">{question.question}</p>
          {question.answer ? (
            <>
              <p className="small muted">Answered {formatDate(question.answeredAt!, true)}</p>
              <p className="description">{question.answer}</p>
            </>
          ) : question.closedAt ? (
            <p className="small muted">No answer needed anymore.</p>
          ) : (
            <p className="small muted">
              {viewer === 'requester' ? 'Waiting for your answer.' : "Waiting for the requester's answer."}
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * The requester answers their approvers' open questions: the one thing they
 * can write on a request while it waits for approval.
 */
export function RequesterApprovalQuestions({
  ticketId,
  approvals,
  onAnswered,
}: {
  ticketId: number
  approvals: TicketApprovalRecord[] | undefined
  onAnswered: () => void
}) {
  const pending = approvals?.find((approval) => approval.state === 'PENDING')
  const open = pending?.questions?.filter(isOpenQuestion) ?? []
  if (!open.length) return null
  return (
    <section className="panel detail-body approval-questions-panel">
      <h2>{open.length > 1 ? 'Your approvers have questions' : 'Your approver has a question'}</h2>
      {open.map((question) => (
        <AnswerForm key={question.id} ticketId={ticketId} question={question} onAnswered={onAnswered} />
      ))}
    </section>
  )
}

function AnswerForm({
  ticketId,
  question,
  onAnswered,
}: {
  ticketId: number
  question: ApprovalQuestion
  onAnswered: () => void
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const tooShort = text.trim().length < APPROVAL_QUESTION_MIN
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || tooShort) return
    setBusy(true)
    setError(undefined)
    try {
      await answerApprovalQuestion(ticketId, question.id, text.trim())
      toast.success('Answer sent')
      setText('')
      onAnswered()
    } catch (failure) {
      setError(failure)
      onAnswered()
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="approval-answer" onSubmit={(event) => void submit(event)}>
      <p className="small muted">
        {question.askedBy.displayName} asked, {formatDate(question.askedAt, true)}:
      </p>
      <p className="description">{question.question}</p>
      <label className="field">
        <span>Your answer</span>
        <textarea
          value={text}
          rows={3}
          maxLength={APPROVAL_QUESTION_MAX}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <p className="small muted">At least {APPROVAL_QUESTION_MIN} characters. Your approvers see the answer.</p>
      {!!error && (
        <p className="form-error" role="alert">
          {getApiErrorMessage(error, 'Could not send your answer.')}
        </p>
      )}
      <div className="form-footer">
        <button className="button" disabled={busy || tooShort}>
          {busy ? 'Sending...' : 'Send answer'}
        </button>
      </div>
    </form>
  )
}

/**
 * Line manager approval on a ticket page: who was asked, their decisions,
 * questions to the requester and any skip. The requester and support both
 * see it; approvers' comments stay on the approval page.
 */
export function TicketApprovals({
  approvals,
  viewer = 'approver',
}: {
  approvals: TicketApprovalRecord[] | undefined
  /** Whose words the open questions wait for. */
  viewer?: 'approver' | 'requester'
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
              <ApprovalQuestions questions={approval.questions} viewer={viewer} />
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
              <ApprovalQuestions questions={approval.questions} viewer={viewer} />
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
        changed and has no conversation, except to answer your approvers'
        questions: if something is wrong, cancel it and submit a new request.
      </p>
    </div>
  )
}
