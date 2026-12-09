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
}

/** One approval round (or a skip) as the requester and support see it. */
export type TicketApprovalRecord = {
  id: number
  rule: ApprovalRule
  state: ApprovalState
  source: 'LINE_MANAGERS' | 'DEPARTMENT_HEAD' | null
  skipReason: 'NO_APPROVER' | 'MOVED_BY_SUPPORT' | null
  requestedAt: string
  decidedAt: string | null
  recordedBy: Person | null
  approvers: ApproverRow[]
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
    requestedAt: string
    decidedAt: string | null
    approvers: (ApproverRow & { id: number })[]
  }
  canDecide: boolean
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
export const approverSlotLabels: Record<ApproverSlot, string> = {
  PRIMARY: 'Primary line manager',
  ADDITIONAL: 'Line manager',
  DEPARTMENT_HEAD: 'Department head',
  ESCALATION: 'Passed up the chain',
}
export const skipReasonLabels = {
  NO_APPROVER: 'No line manager or department head could approve, so it went straight to support.',
  MOVED_BY_SUPPORT: 'Support moved the ticket into a category that needs approval; approval was not requested.',
} as const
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
