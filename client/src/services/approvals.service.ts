import api from './api'
import type { Attachment } from './attachments.service'
import type { FormAnswers, FormField, TicketStatus } from '@/types/tickets'

export type ApprovalRule = 'PRIMARY' | 'ANY' | 'ALL'
export type ApprovalState =
  | 'PENDING'
  | 'APPROVED'
  | 'DECLINED'
  | 'WITHDRAWN'
  | 'SKIPPED'
export type ApproverSlot =
  | 'PRIMARY'
  | 'ADDITIONAL'
  | 'DEPARTMENT_HEAD'
  | 'ESCALATION'
type Person = { id: number; displayName: string }

export type ApproverRow = {
  user: Person
  slot: ApproverSlot
  askedAt: string
  decision: 'APPROVED' | 'DECLINED' | null
  decidedAt: string | null
  /** Shown to approvers only. */
  comment?: string | null
  escalatedFrom: Person | null
  /** An administrator approved on this approver's behalf. */
  actedBy?: Person | null
  /** Why, shown to approvers only. */
  actedReason?: string | null
}
export type SkipReason = 'NO_APPROVER' | 'MOVED_BY_SUPPORT' | 'ADMIN_SKIPPED'

/** An approver's question to the requester, and the answer. */
export type ApprovalQuestion = {
  id: number
  question: string
  askedAt: string
  answer: string | null
  answeredAt: string | null
  /** Closed unanswered: the request was decided or withdrawn first. */
  closedAt: string | null
  askedBy: Person
}
export const APPROVAL_QUESTION_MIN = 10
export const APPROVAL_QUESTION_MAX = 2000
export const isOpenQuestion = (question: ApprovalQuestion) =>
  !question.answeredAt && !question.closedAt

/** One approval round (or a skip) as the requester and support see it. */
export type TicketApprovalRecord = {
  id: number
  rule: ApprovalRule
  state: ApprovalState
  source: 'LINE_MANAGERS' | 'DEPARTMENT_HEAD' | null
  skipReason: SkipReason | null
  /** Why an administrator skipped approval. */
  skipNote?: string | null
  requestedAt: string
  decidedAt: string | null
  recordedBy: Person | null
  approvers: ApproverRow[]
  questions?: ApprovalQuestion[]
}

export type ApprovalListItem = {
  id: number
  ticketId: number
  title: string
  category: string
  requester: Person
  submittedAt: string
  askedAt: string
  slot: ApproverSlot
  state: ApprovalState
  myDecision: 'APPROVED' | 'DECLINED' | null
  /** I asked the requester something not yet answered. */
  waitingForAnswer?: boolean
  ticketStatus: TicketStatus
}

export type ApprovalDetail = {
  ticket: {
    id: number
    title: string
    description: string
    status: TicketStatus
    submittedAt: string
    category: { id: number; name: string }
    requester: Person & { jobTitle: string | null; department: string | null }
    regions: 'ALL' | string[]
    departments: 'ALL' | string[]
    attachments: Pick<Attachment, 'id' | 'filename' | 'contentType' | 'byteSize'>[]
    form: { fields: FormField[]; answers: FormAnswers } | null
  }
  approval: {
    rule: ApprovalRule
    state: ApprovalState
    source: 'LINE_MANAGERS' | 'DEPARTMENT_HEAD' | null
    skipReason: SkipReason | null
    skipNote: string | null
    skippedBy: Person | null
    requestedAt: string
    decidedAt: string | null
    approvers: (ApproverRow & { id: number })[]
    questions: ApprovalQuestion[]
  }
  canDecide: boolean
  /** Undecided, with no unanswered question of my own. */
  canAsk: boolean
}

export const approvalRuleLabels: Record<ApprovalRule, string> = {
  PRIMARY: 'Primary line manager',
  ANY: 'Any one line manager',
  ALL: 'All line managers',
}
export const approvalStateLabels: Record<ApprovalState, string> = {
  PENDING: 'Waiting for approval',
  APPROVED: 'Approved',
  DECLINED: 'Declined',
  WITHDRAWN: 'Cancelled by the requester',
  SKIPPED: 'Approval not requested',
}
/** The state, naming an administrator's skip as such. */
export function approvalStateLabel(approval: { state: ApprovalState; skipReason?: SkipReason | null }) {
  return approval.skipReason === 'ADMIN_SKIPPED' ? 'Approval skipped' : approvalStateLabels[approval.state]
}
export const approverSlotLabels: Record<ApproverSlot, string> = {
  PRIMARY: 'Primary line manager',
  ADDITIONAL: 'Line manager',
  DEPARTMENT_HEAD: 'Department head',
  ESCALATION: 'Passed up the chain',
}
export const skipReasonLabels = {
  NO_APPROVER: 'No line manager or department head could approve, so it went straight to support.',
  MOVED_BY_SUPPORT: 'Support moved the ticket into a category that needs approval; approval was not requested.',
  ADMIN_SKIPPED: 'Approval skipped by an administrator.',
} as const

/** "Approval skipped by <admin>: <reason>" for an administrator's skip. */
export function skipText(approval: {
  skipReason: SkipReason | null
  skipNote?: string | null
  recordedBy?: Person | null
}) {
  if (approval.skipReason !== 'ADMIN_SKIPPED')
    return approval.skipReason ? skipReasonLabels[approval.skipReason] : ''
  const who = approval.recordedBy?.displayName ?? 'an administrator'
  return `Approval skipped by ${who}${approval.skipNote ? `: ${approval.skipNote}` : '.'}`
}

/** A stuck request as administrators see it. */
export type AdminPendingApproval = {
  /** The approval round. */
  id: number
  ticketId: number
  title: string
  category: string
  requester: Person
  submittedAt: string
  requestedAt: string
  rule: ApprovalRule
  source: 'LINE_MANAGERS' | 'DEPARTMENT_HEAD' | null
  approvers: {
    id: number
    user: Person
    active: boolean
    slot: ApproverSlot
    askedAt: string
    decision: 'APPROVED' | 'DECLINED' | null
    escalatedAt: string | null
  }[]
  /** Why this administrator can't act on it. */
  blocked: 'OWN_REQUEST' | 'APPROVER' | null
  /** An approver asked the requester something not yet answered. */
  waitingForRequester?: boolean
}
export const ADMIN_APPROVAL_REASON_MIN = 10

export async function approveOnBehalf(ticketId: number, approverId: number, reason: string) {
  return (
    await api.post<{ decided: boolean }>(`/admin/approvals/${ticketId}/approve-on-behalf`, {
      approverId,
      reason,
    })
  ).data
}
export async function skipApproval(ticketId: number, reason: string) {
  return (await api.post<{ decided: boolean }>(`/admin/approvals/${ticketId}/skip`, { reason })).data
}
export const APPROVER_DECLINE_MIN = 10

export async function getApprovalSummary(signal: AbortSignal) {
  return (
    await api.get<{ pending: number; asked: boolean }>('/approvals/summary', {
      signal,
    })
  ).data
}
export async function getApproval(ticketId: number, signal: AbortSignal) {
  return (await api.get<ApprovalDetail>(`/approvals/${ticketId}`, { signal }))
    .data
}
export async function approveRequest(ticketId: number, comment: string) {
  return (
    await api.post<ApprovalDetail>(`/approvals/${ticketId}/approve`, {
      comment: comment.trim() || undefined,
    })
  ).data
}
export async function declineRequest(ticketId: number, reason: string) {
  return (
    await api.post<ApprovalDetail>(`/approvals/${ticketId}/decline`, {
      reason,
    })
  ).data
}
/** Asks the requester something before deciding. */
export async function askRequester(ticketId: number, text: string) {
  return (await api.post<ApprovalDetail>(`/approvals/${ticketId}/questions`, { text })).data
}
/** The requester answers a question on their own request. */
export async function answerApprovalQuestion(ticketId: number, questionId: number, text: string) {
  return (
    await api.post<{ answered: boolean }>(`/approvals/${ticketId}/questions/${questionId}/answer`, { text })
  ).data
}
