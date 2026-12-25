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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Avatar } from './Avatar'
import { DetailCard } from './patterns/DetailCard'
import { Notice } from './patterns/Notice'
import { ReasonField } from './patterns/ReasonField'

function decisionText(approver: ApproverRow) {
  if (!approver.decision) return 'No decision yet'
  const when = formatDate(approver.decidedAt!, true)
  if (approver.decision === 'DECLINED') return `Declined ${when}`
  return approver.actedBy
    ? `Approved by ${approver.actedBy.displayName} on behalf of ${approver.user.displayName}, ${when}`
    : `Approved ${when}`
}

function ApproverList({ approvers }: { approvers: ApproverRow[] }) {
  return (
    <ul className="approver-list m-0 grid list-none gap-3 p-0">
      {approvers.map((approver) => (
        <li key={`${approver.user.id}-${approver.askedAt}`} className="flex min-w-0 items-start gap-2.5">
          <Avatar displayName={approver.user.displayName} size={26} />
          <span className="grid min-w-0 flex-1 gap-0.5 text-small [overflow-wrap:anywhere]">
            <strong className="font-medium">{approver.user.displayName}</strong>
            <span className="text-caption text-muted-foreground">
              {approverSlotLabels[approver.slot]}
              {approver.escalatedFrom ? ` (for ${approver.escalatedFrom.displayName})` : ''}
            </span>
            <span
              className={`text-caption ${approver.decision === 'APPROVED' ? 'text-success' : approver.decision === 'DECLINED' ? 'text-danger' : 'text-muted-foreground'}`}
            >
              {decisionText(approver)}
            </span>
            {approver.comment && <span className="text-caption">{approver.comment}</span>}
            {approver.actedReason && <span className="text-caption">Reason given: {approver.actedReason}</span>}
          </span>
        </li>
      ))}
    </ul>
  )
}

function ApprovalQuestions({ questions, viewer = 'approver' }: { questions: ApprovalQuestion[] | undefined; viewer?: 'approver' | 'requester' }) {
  if (!questions?.length) return null
  return (
    <ul className="approval-questions m-0 grid list-none gap-3 border-t border-border p-0 pt-4">
      {questions.map((question) => (
        <li key={question.id} className="grid gap-1 text-small [overflow-wrap:anywhere]">
          <span className="text-caption text-muted-foreground">
            {question.askedBy.displayName} asked, {formatDate(question.askedAt, true)}
          </span>
          <span className="whitespace-pre-wrap">{question.question}</span>
          {question.answer ? (
            <>
              <span className="text-caption text-muted-foreground">Answered {formatDate(question.answeredAt!, true)}</span>
              <span className="whitespace-pre-wrap">{question.answer}</span>
            </>
          ) : (
            <span className="text-caption text-muted-foreground">
              {question.closedAt
                ? 'No answer needed anymore.'
                : viewer === 'requester'
                  ? 'Waiting for your answer.'
                  : 'Waiting for the requester’s answer.'}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

export function RequesterApprovalQuestions({
  ticketId,
  approvals,
  onAnswered,
}: {
  ticketId: number
  approvals: TicketApprovalRecord[] | undefined
  onAnswered: () => void
}) {
  const open = approvals?.find((approval) => approval.state === 'PENDING')?.questions?.filter(isOpenQuestion) ?? []
  if (!open.length) return null
  return (
    <DetailCard
      title={open.length > 1 ? 'Your approvers have questions' : 'Your approver has a question'}
      titleId="approval-questions-title"
      className="approval-questions-panel border-warning/50"
    >
      {open.map((question) => (
        <AnswerForm key={question.id} ticketId={ticketId} question={question} onAnswered={onAnswered} />
      ))}
    </DetailCard>
  )
}

function AnswerForm({ ticketId, question, onAnswered }: { ticketId: number; question: ApprovalQuestion; onAnswered: () => void }) {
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
    <form className="approval-answer grid gap-3 [&_.field]:mt-0" onSubmit={(event) => void submit(event)}>
      <div className="grid gap-1">
        <span className="text-caption text-muted-foreground">
          {question.askedBy.displayName} asked, {formatDate(question.askedAt, true)}
        </span>
        <p className="m-0 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{question.question}</p>
      </div>
      <ReasonField
        label="Your answer"
        hint={`At least ${APPROVAL_QUESTION_MIN} characters. Your approvers see it.`}
        rows={3}
        maxLength={APPROVAL_QUESTION_MAX}
        value={text}
        onChange={setText}
      />
      {!!error && <Notice tone="danger" role="alert">{getApiErrorMessage(error, 'Could not send your answer.')}</Notice>}
      <Button className="justify-self-end" disabled={busy || tooShort}>{busy ? 'Sending…' : 'Send answer'}</Button>
    </form>
  )
}

const stateTone: Record<TicketApprovalRecord['state'], 'neutral' | 'success' | 'warning' | 'danger'> = {
  PENDING: 'warning',
  APPROVED: 'success',
  DECLINED: 'danger',
  WITHDRAWN: 'neutral',
  SKIPPED: 'neutral',
}

export function TicketApprovals({
  approvals,
  viewer = 'approver',
}: {
  approvals: TicketApprovalRecord[] | undefined
  viewer?: 'approver' | 'requester'
}) {
  const shown = (approvals ?? []).filter(
    (approval) => viewer !== 'requester' || !approval.skipReason || approval.skipReason === 'ADMIN_SKIPPED',
  )
  if (!shown.length) return null
  return (
    <DetailCard title="Approval" titleId="ticket-approval-title" tight className="ticket-approvals">
      {shown.map((approval) => (
        <div key={approval.id} className="approval-round grid gap-3 not-first:border-t not-first:border-border not-first:pt-4">
          <div className="grid justify-items-start gap-1.5">
            <Badge tone={stateTone[approval.state]} className="whitespace-normal">{approvalStateLabel(approval)}</Badge>
            <span className="text-caption text-muted-foreground">
              {approval.skipReason ? (
                <>
                  {skipText(approval)}
                  {approval.skipReason !== 'ADMIN_SKIPPED' && approval.recordedBy ? ` Moved by ${approval.recordedBy.displayName}.` : ''}{' '}
                  {formatDate(approval.decidedAt ?? approval.requestedAt, true)}
                </>
              ) : (
                <>
                  {approvalRuleLabels[approval.rule]}. Asked {formatDate(approval.requestedAt, true)}
                  {approval.source === 'DEPARTMENT_HEAD' && '. No line manager could approve, so the department head was asked'}
                </>
              )}
            </span>
          </div>
          {(!approval.skipReason || approval.skipReason === 'ADMIN_SKIPPED') && (
            <>
              <ApproverList approvers={approval.approvers} />
              <ApprovalQuestions questions={approval.questions} viewer={viewer} />
            </>
          )}
        </div>
      ))}
    </DetailCard>
  )
}
