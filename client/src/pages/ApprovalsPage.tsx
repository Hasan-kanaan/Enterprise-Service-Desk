import { useCallback, useRef, useState, type ReactNode } from 'react'
import { Check, CircleCheck, Inbox, MessageCircleQuestion, SearchX, X } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AdminDialog } from '@/components/AdminDialog'
import { Avatar } from '@/components/Avatar'
import { AnswerList } from '@/components/CategoryQuestions'
import { Pagination } from '@/components/patterns/Pagination'
import { BackLink } from '@/components/patterns/BackLink'
import { EmptyState } from '@/components/patterns/EmptyState'
import { FilterTabs } from '@/components/patterns/FilterTabs'
import { Notice } from '@/components/patterns/Notice'
import { OptionalTag } from '@/components/patterns/OptionalTag'
import { PageHeader } from '@/components/patterns/PageHeader'
import { ReasonField } from '@/components/patterns/ReasonField'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { RefreshSurface } from '@/components/RefreshSurface'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowHeader } from '@/components/ui/table'
import { useAppSelector } from '@/hooks/storeHooks'
import { useListFilters } from '@/hooks/useListFilters'
import { useNotificationChanges } from '@/hooks/useNotificationChanges'
import { useNumberedList } from '@/hooks/useNumberedList'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import {
  APPROVAL_QUESTION_MAX,
  APPROVAL_QUESTION_MIN,
  APPROVER_DECLINE_MIN,
  approvalRuleLabels,
  approvalStateLabel,
  approvalStateLabels,
  approveRequest,
  approverSlotLabels,
  askRequester,
  declineRequest,
  getApproval,
  isOpenQuestion,
  skipText,
  type ApprovalDetail,
  type ApprovalListItem,
  type ApprovalQuestion,
  type ApprovalState,
  type ApproverRow,
} from '@/services/approvals.service'
import { downloadAttachment, FileUnavailableError } from '@/services/attachments.service'
import { formatDate } from '@/types/ticketPresentation'

const stateTones: Record<ApprovalState, 'warning' | 'success' | 'danger' | 'neutral'> = {
  PENDING: 'warning',
  APPROVED: 'success',
  DECLINED: 'danger',
  WITHDRAWN: 'neutral',
  SKIPPED: 'neutral',
}

function listLabel(item: ApprovalListItem) {
  if (item.state !== 'PENDING') return approvalStateLabels[item.state]
  if (item.myDecision) return 'You approved, others left'
  return item.waitingForAnswer ? 'Waiting for an answer' : 'Waiting for you'
}

export function ApprovalsPage() {
  const filters = useListFilters()
  const show = filters.get('show') === 'all' ? 'all' : 'pending'
  const resource = useNumberedList<ApprovalListItem>('/approvals', { show })
  return (
    <RefreshSurface busy={resource.refreshing}>
      <div className="ticket-workspace grid gap-6">
        <PageHeader title="Approvals" description="Requests from people who report to you." />
        <TableCard>
          <FilterTabs
            label="Approval filter"
            value={show}
            options={[['pending', 'Waiting for you'], ['all', 'All']] as const}
            onChange={(value) => filters.set('show', value === 'pending' ? '' : value)}
          />
          {resource.loading && !resource.items.length ? (
            <LoadingState label="Loading approvals..." />
          ) : resource.error && !resource.items.length ? (
            <ErrorState error={resource.error} onRetry={resource.reload} />
          ) : !resource.items.length ? (
            show === 'pending' ? (
              <EmptyState
                icon={CircleCheck}
                tone="success"
                title="Nothing waiting for you"
                description="New requests appear here, and you get a notification."
              />
            ) : (
              <EmptyState icon={Inbox} title="No approval requests yet" description="Requests you’re asked to approve appear here." />
            )
          ) : (
            <Table label="Approval requests" className="approval-table sm:min-w-[640px]">
              <TableHeader>
                <tr>
                  <TableHead scope="col">Request</TableHead>
                  <TableHead scope="col" className="max-sm:hidden">From</TableHead>
                  <TableHead scope="col" className="max-sm:hidden">Asked</TableHead>
                  <TableHead scope="col">Status</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {resource.items.map((item) => (
                  <TableRow key={item.id} className="relative">
                    <TableRowHeader>
                      <Link
                        to={`/approvals/${item.ticketId}`}
                        className="font-medium text-foreground no-underline outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                      >
                        {item.title}
                      </Link>
                      <span className="block text-caption text-muted-foreground">#{item.ticketId} · {item.category}<span className="sm:hidden"> · {item.requester.displayName}</span></span>
                    </TableRowHeader>
                    <TableCell className="max-sm:hidden">{item.requester.displayName}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground max-sm:hidden">{formatDate(item.askedAt, true)}</TableCell>
                    <TableCell>
                      <Badge tone={item.state === 'PENDING' && (item.myDecision || item.waitingForAnswer) ? 'neutral' : stateTones[item.state]} className="approval-state">
                        {listLabel(item)}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <Pagination page={resource.page} pageSize={resource.pageSize} total={resource.total} busy={resource.refreshing} onPageChange={resource.setPage} label="Approval pages" />
        </TableCard>
      </div>
    </RefreshSurface>
  )
}

const listOrAll = (value: 'ALL' | string[], all: string) =>
  value === 'ALL' ? all : value.length ? value.join(', ') : '—'

type Decision = 'approve' | 'decline' | 'ask'

export function ApprovalPage() {
  const ticketId = Number(useParams().ticketId)
  const me = useAppSelector((state) => state.auth.user?.id)
  const [revision, setRevision] = useState(0)
  const resource = useResource(
    useCallback((signal: AbortSignal) => getApproval(ticketId, signal), [ticketId]),
    revision,
  )
  const [result, setResult] = useState<{ detail: ApprovalDetail; replaces?: ApprovalDetail }>()
  useNotificationChanges((kind) => {
    if (kind !== 'read') void resource.refresh()
  })
  const [deciding, setDeciding] = useState<Decision | null>(null)
  const [changed, setChanged] = useState(false)
  const data = result && result.replaces === resource.data ? result.detail : resource.data

  if (resource.loading && !data) return <LoadingState label="Loading request..." variant="detail" />
  if (!data)
    return getApiStatus(resource.error) === 404 ? (
      <TableCard>
        <EmptyState
          icon={SearchX}
          title="Approval request not found"
          description="It may not exist, or you weren’t asked to approve it."
          action={<Button asChild variant="secondary"><Link to="/approvals">Back to approvals</Link></Button>}
        />
      </TableCard>
    ) : (
      <ErrorState error={resource.error} onRetry={resource.reload} />
    )
  const { ticket, approval } = data
  const { requester } = ticket
  const decisionButtons = (
    <>
      <Button onClick={() => setDeciding('approve')}>
        <Check aria-hidden="true" />
        Approve
      </Button>
      <Button variant="destructive" onClick={() => setDeciding('decline')}>
        <X aria-hidden="true" />
        Decline
      </Button>
      {data.canAsk && (
        <Button variant="secondary" onClick={() => setDeciding('ask')}>
          <MessageCircleQuestion aria-hidden="true" />
          <span>Ask<span className="max-sm:sr-only"> {requester.displayName} a question</span></span>
        </Button>
      )}
    </>
  )
  return (
    <RefreshSurface busy={!!(resource.loading && data)}>
      <div className="ticket-workspace grid gap-6 max-sm:pb-20">
        <BackLink to="/approvals">Approvals</BackLink>
        <PageHeader
          title={ticket.title}
          description={
            <span className="flex flex-wrap items-center gap-2">
              <Badge tone={stateTones[approval.state]} className="approval-state">
                {approval.state === 'PENDING' && data.canDecide ? 'Waiting for you' : approvalStateLabel(approval)}
              </Badge>
              #{ticket.id} · {[requester.displayName, requester.jobTitle, requester.department].filter(Boolean).join(', ')} · Submitted{' '}
              {formatDate(ticket.submittedAt, true)}
            </span>
          }
        />
        <ApprovalNotice data={data} me={me} changed={changed} />
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid min-w-0 gap-5">
            <RequestCard ticket={ticket} />
            {approval.questions.length > 0 && <QuestionsCard questions={approval.questions} requester={requester.displayName} />}
          </div>
          <aside className="grid min-w-0 gap-5 sm:max-lg:row-start-1" aria-label="Decision and approvers">
            {data.canDecide && (
              <TableCard role="region" aria-label="Your decision" className="max-sm:hidden">
                <TableCardHeader title="Your decision" description="Support starts once this is approved." />
                <div className="grid gap-2 px-6 max-sm:px-4 py-4">{decisionButtons}</div>
              </TableCard>
            )}
            <ApproversCard approvers={approval.approvers} rule={approvalRuleLabels[approval.rule]} me={me} />
          </aside>
        </div>
        {data.canDecide && (
          <div className="fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-border bg-surface-2 p-4 sm:hidden [&_button]:min-h-11 [&_button]:flex-1">
            {decisionButtons}
          </div>
        )}
      </div>
      {deciding && (
        <DecisionDialog
          kind={deciding}
          ticket={ticket}
          onClose={() => setDeciding(null)}
          onDecided={(next) => {
            setChanged(false)
            setResult({ detail: next, replaces: resource.data })
            setDeciding(null)
          }}
          onChangedMeanwhile={() => {
            setChanged(true)
            setDeciding(null)
            setResult(undefined)
            setRevision((value) => value + 1)
          }}
        />
      )}
    </RefreshSurface>
  )
}

function ApprovalNotice({ data, me, changed }: { data: ApprovalDetail; me?: number; changed: boolean }) {
  const { approval, ticket } = data
  if (changed)
    return (
      <Notice tone="warning" role="alert" title="This request changed">
        Your decision was not saved. The latest version is shown below.
      </Notice>
    )
  if (approval.state === 'APPROVED') return <Notice tone="success" role="status" title="Approved">It’s now with support.</Notice>
  if (approval.state === 'WITHDRAWN')
    return <Notice role="status" title={`${ticket.requester.displayName} cancelled this request`}>No decision is needed.</Notice>
  if (approval.state === 'DECLINED') {
    const decliner = approval.approvers.find((approver) => approver.decision === 'DECLINED')
    return (
      <Notice tone="danger" role="status" title={decliner ? `${decliner.user.id === me ? 'You' : decliner.user.displayName} declined this` : 'Declined'}>
        {decliner?.comment}
      </Notice>
    )
  }
  if (approval.skipReason) return <Notice role="status" title={approvalStateLabel(approval)}>{skipText({ ...approval, recordedBy: approval.skippedBy })}</Notice>
  const mine = approval.approvers.find((approver) => approver.user.id === me)
  const others = approval.approvers.filter((approver) => !approver.decision).map((approver) => approver.user.displayName)
  if (mine?.decision === 'APPROVED' && others.length)
    return (
      <Notice tone="success" role="status" title="You approved this">
        {others.join(', ')} still {others.length === 1 ? 'needs' : 'need'} to decide.
      </Notice>
    )
  return null
}

function RequestCard({ ticket }: { ticket: ApprovalDetail['ticket'] }) {
  const facts: [string, ReactNode][] = [
    ['Category', ticket.category.name],
    ['Regions', listOrAll(ticket.regions, 'All regions')],
    ['Departments', listOrAll(ticket.departments, 'All departments')],
    [
      'Files',
      ticket.attachments.length ? (
        <span className="grid justify-items-start gap-1">
          {ticket.attachments.map((file) => (
            <Button
              key={file.id}
              variant="link"
              className="[overflow-wrap:anywhere]"
              onClick={() =>
                void downloadAttachment({ ...file, createdAt: ticket.submittedAt, deletedAt: null }).catch((failure: unknown) =>
                  failure instanceof FileUnavailableError
                    ? toast(failure.message)
                    : toast.error(getApiErrorMessage(failure, 'Could not download the file.')),
                )
              }
            >
              {file.filename ?? `File ${file.id}`}
            </Button>
          ))}
        </span>
      ) : (
        '—'
      ),
    ],
  ]
  return (
    <TableCard role="region" aria-label="Request">
      <TableCardHeader title="Request" />
      <div className="grid gap-5 px-6 max-sm:px-4 py-5">
        <p className="m-0 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{ticket.description}</p>
        {ticket.form && (
          <div className="ticket-answers border-t border-border pt-4">
            <AnswerList fields={ticket.form.fields} answers={ticket.form.answers} />
          </div>
        )}
        <dl className="m-0 grid gap-3 border-t border-border pt-4 text-small">
          {facts.map(([label, value]) => (
            <div key={label} className="grid grid-cols-[120px_minmax(0,1fr)] gap-4">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="m-0 [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </TableCard>
  )
}

function Message({ name, meta, children }: { name: string; meta: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <Avatar displayName={name} size={28} />
      <div className="grid min-w-0 gap-1">
        <span className="text-caption text-muted-foreground">
          <strong className="font-semibold text-foreground">{name}</strong> {meta}
        </span>
        <p className="m-0 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</p>
      </div>
    </div>
  )
}

function QuestionsCard({ questions, requester }: { questions: ApprovalQuestion[]; requester: string }) {
  return (
    <TableCard role="region" aria-label="Questions and answers">
      <TableCardHeader title="Questions and answers" />
      <ul className="m-0 list-none p-0">
        {questions.map((question) => (
          <li key={question.id} className="grid gap-4 border-b border-border px-6 max-sm:px-4 py-4 last:border-b-0">
            <Message name={question.askedBy.displayName} meta={`asked · ${formatDate(question.askedAt, true)}`}>{question.question}</Message>
            {question.answer ? (
              <Message name={requester} meta={`answered · ${formatDate(question.answeredAt!, true)}`}>{question.answer}</Message>
            ) : (
              <p className="m-0 text-small text-muted-foreground">
                {isOpenQuestion(question)
                  ? `Waiting for ${requester}’s answer. Reminders are paused, and you can still decide.`
                  : 'No answer needed anymore.'}
              </p>
            )}
          </li>
        ))}
      </ul>
    </TableCard>
  )
}

function decisionText({ decision, decidedAt, actedBy }: ApproverRow) {
  if (!decision) return 'No decision yet'
  const when = formatDate(decidedAt!, true)
  if (decision === 'DECLINED') return `Declined ${when}`
  return actedBy ? `Approved by ${actedBy.displayName} for them, ${when}` : `Approved ${when}`
}

function ApproversCard({ approvers, rule, me }: { approvers: ApproverRow[]; rule: string; me?: number }) {
  return (
    <TableCard role="region" aria-label="Approvers">
      <TableCardHeader title="Approvers" description={`${rule} must approve`} />
      <ul className="approver-list m-0 list-none p-0">
        {approvers.map((approver) => (
          <li key={`${approver.user.id}-${approver.askedAt}`} className="flex gap-3 border-b border-border px-6 max-sm:px-4 py-3 last:border-b-0">
            <Avatar displayName={approver.user.displayName} size={28} />
            <div className="grid min-w-0 gap-0.5 text-caption text-muted-foreground [overflow-wrap:anywhere]">
              <strong className="text-small font-medium text-foreground">{approver.user.displayName}</strong>
              <span>
                {approver.user.id === me && 'You · '}
                {approverSlotLabels[approver.slot]}
                {approver.escalatedFrom && `, for ${approver.escalatedFrom.displayName}`}
              </span>
              <span
                className={
                  approver.decision === 'APPROVED' ? 'text-success' : approver.decision === 'DECLINED' ? 'text-danger' : undefined
                }
              >
                {decisionText(approver)}
              </span>
              {approver.comment && <p className="m-0 text-small text-foreground">{approver.comment}</p>}
              {approver.actedReason && <p className="m-0">Reason given: {approver.actedReason}</p>}
            </div>
          </li>
        ))}
      </ul>
    </TableCard>
  )
}

function DecisionDialog({
  kind,
  ticket,
  onClose,
  onDecided,
  onChangedMeanwhile,
}: {
  kind: Decision
  ticket: ApprovalDetail['ticket']
  onClose: () => void
  onDecided: (next: ApprovalDetail) => void
  onChangedMeanwhile: () => void
}) {
  const [text, setText] = useState('')
  const decided = useRef<ApprovalDetail>(undefined)
  const name = ticket.requester.displayName
  const copy = {
    approve: {
      title: 'Approve this request?',
      submitLabel: 'Approve request',
      busyLabel: 'Approving…',
      done: 'Request approved',
      label: <span>Note for the other approvers<OptionalTag /></span>,
      hint: undefined,
      min: 0,
      max: 2000,
      send: () => approveRequest(ticket.id, text),
    },
    decline: {
      title: 'Decline this request?',
      submitLabel: 'Decline request',
      busyLabel: 'Declining…',
      done: 'Request declined',
      label: 'Why are you declining?',
      hint: `${name} sees this. At least ${APPROVER_DECLINE_MIN} characters.`,
      min: APPROVER_DECLINE_MIN,
      max: 2000,
      send: () => declineRequest(ticket.id, text.trim()),
    },
    ask: {
      title: `Ask ${name} a question`,
      submitLabel: 'Send question',
      busyLabel: 'Sending…',
      done: 'Question sent to the requester',
      label: 'Your question',
      hint: 'The request stays waiting, and you can still decide at any time.',
      min: APPROVAL_QUESTION_MIN,
      max: APPROVAL_QUESTION_MAX,
      send: () => askRequester(ticket.id, text.trim()),
    },
  }[kind]
  return (
    <AdminDialog
      title={copy.title}
      description={ticket.title}
      submitLabel={copy.submitLabel}
      busyLabel={copy.busyLabel}
      destructive={kind === 'decline'}
      valid={text.trim().length >= copy.min}
      missing={`Write at least ${copy.min} characters.`}
      onClose={onClose}
      onDone={() => {
        toast.success(copy.done)
        if (decided.current) onDecided(decided.current)
      }}
      submit={async () => {
        try {
          decided.current = await copy.send()
        } catch (failure) {
          if (getApiStatus(failure) === 409) onChangedMeanwhile()
          throw failure
        }
      }}
    >
      {kind === 'decline' && <Notice tone="warning">This is final. {name} can submit a new request.</Notice>}
      <ReasonField label={copy.label} value={text} onChange={setText} maxLength={copy.max} rows={4} hint={copy.hint} />
    </AdminDialog>
  )
}
