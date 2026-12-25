import type { AiFeedbackReason } from './ai-feedback'
import type { DeclineCategory } from './tickets'
export interface AnalyticsGroup {
  name: string
  archived: boolean
  created: number
  open: number
  reopened: number
}

export interface RatingGroup {
  name: string
  count: number
  average: number
  low: number
}
export interface AnalyticsRatings {
  count: number
  average: number | null
  low: number
  distribution: { score: number; count: number }[]
  teams: { rows: RatingGroup[]; totalGroups: number }
  categories: { rows: RatingGroup[]; totalGroups: number }
  agents: { rows: RatingGroup[]; totalGroups: number }
}
export interface HelpArticleUsage {
  id: number
  title: string
  suggestionOpens: number
  otherOpens: number
  ticketsAvoided: number
  helpful: number
  notHelpful: number
}
export interface AnalyticsHelp {
  suggestionOpens: number
  otherOpens: number
  ticketsAvoided: number
  pendingSolved: number
  helpful: number
  notHelpful: number
  suggestionHelpful: number
  suggestionAnswers: number
  totalArticles: number
  articles: HelpArticleUsage[]
}
export interface AiVotes {
  helpful: number
  notHelpful: number
  reasons: { reason: AiFeedbackReason | null; count: number }[]
}
export interface AnalyticsRange {
  days: number
  from: string
  to: string
  timezone: string
}
export interface AiAnalyticsResponse {
  assistant: AiVotes & { answers: number; searched: number; unmatched: number }
  suggestions: AiVotes & { given: number; unsourced: number }
  chatsKeptDays: number
  range: AnalyticsRange
}
export interface AnalyticsSla {
  firstResponse: { total: number; met: number }
  resolution: { total: number; met: number }
  overdueNow: number
  priorities: {
    priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'
    firstResponseTotal: number
    firstResponseMet: number
    resolutionTotal: number
    resolutionMet: number
    overdueNow: number
  }[]
}
export interface AnalyticsResponse {
  ratings: AnalyticsRatings
  help: AnalyticsHelp
  /** Absent from older servers. */
  sla?: AnalyticsSla
  range: AnalyticsRange
  current: {
    open: number
    awaitingTeam: number
    awaitingAgent: number
    statuses: { status: string; count: number }[]
  }
  period: {
    created: number
    resolved: number
    closed: number
    reopenedTickets: number
    reopenEvents: number
    /** Declined by support in the period; never counted as resolved. */
    declined: number
    /** Declined at line manager approval in the period. */
    approverDeclined: number
  }
  /** Line manager approval; decisions count in the period they were made. */
  approvals: {
    awaitingNow: number
    approved: number
    declined: number
    skippedNoApprover: number
    skippedByAdmin: number
    notRequestedMovedBySupport: number
    medianWaitHours: number | null
  }
  /** Declines in the period by reason category. */
  declines: { category: DeclineCategory; count: number }[]
  resolution: {
    eligibleCycles: number
    medianHours: number | null
    p90Hours: number | null
  }
  trend: { date: string; created: number; resolved: number; closed: number }[]
  aging: { bucket: string; count: number }[]
  groups: Record<
    'categories' | 'tags' | 'regions' | 'departments' | 'combinations',
    { rows: AnalyticsGroup[]; totalGroups: number }
  >
  teams: {
    rows: {
      name: string
      scope: string
      region: string | null
      open: number
      awaitingAgent: number
      eligibleAgents: number
      ticketsPerAgent: number | null
    }[]
    totalGroups: number
  }
  expertise: {
    rows: {
      name: string
      teams: number
      eligibleAgents: number
      open: number
      blocked: number
      awaitingAgent: number
    }[]
    totalGroups: number
  }
}
