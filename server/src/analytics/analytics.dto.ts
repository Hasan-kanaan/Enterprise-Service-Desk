import { IsIn, IsOptional } from 'class-validator';
import { AiFeedbackReason } from '../../generated/prisma/client';

export class AnalyticsQueryDto {
  @IsOptional()
  @IsIn(['7', '30', '90'])
  days?: string;
}

export interface AnalyticsGroup {
  name: string;
  archived: boolean;
  created: number;
  open: number;
  reopened: number;
}

export interface RatingGroup {
  name: string;
  count: number;
  average: number;
  low: number;
}

export interface AnalyticsRatings {
  count: number;
  average: number | null;
  low: number;
  distribution: { score: number; count: number }[];
  teams: { rows: RatingGroup[]; totalGroups: number };
  categories: { rows: RatingGroup[]; totalGroups: number };
  agents: { rows: RatingGroup[]; totalGroups: number };
}

export interface HelpArticleUsage {
  id: number;
  title: string;
  suggestionOpens: number;
  otherOpens: number;
  ticketsAvoided: number;
  helpful: number;
  notHelpful: number;
}

export interface AnalyticsHelp {
  suggestionOpens: number;
  otherOpens: number;
  /** Confirmed: "This solved my problem" and no ticket within 24 hours. */
  ticketsAvoided: number;
  /** Clicks still inside their 24-hour window. */
  pendingSolved: number;
  helpful: number;
  notHelpful: number;
  suggestionHelpful: number;
  suggestionAnswers: number;
  totalArticles: number;
  articles: HelpArticleUsage[];
}

export interface AnalyticsRange {
  days: number;
  from: string;
  to: string;
  timezone: string;
}

export interface AiVotes {
  helpful: number;
  notHelpful: number;
  reasons: { reason: AiFeedbackReason | null; count: number }[];
}

export interface AiAnalytics {
  assistant: AiVotes & { answers: number; searched: number; unmatched: number };
  suggestions: AiVotes & { given: number; unsourced: number };
}

export interface AiAnalyticsResponse extends AiAnalytics {
  range: AnalyticsRange;
  chatsKeptDays: number;
}

/** Response targets met on time in the period. */
export interface AnalyticsSla {
  firstResponse: { total: number; met: number };
  resolution: { total: number; met: number };
  overdueNow: number;
  priorities: {
    priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
    firstResponseTotal: number;
    firstResponseMet: number;
    resolutionTotal: number;
    resolutionMet: number;
    overdueNow: number;
  }[];
}

export interface AnalyticsResponse {
  ratings: AnalyticsRatings;
  help: AnalyticsHelp;
  sla: AnalyticsSla;
  range: AnalyticsRange;
  current: {
    open: number;
    awaitingTeam: number;
    awaitingAgent: number;
    statuses: { status: string; count: number }[];
  };
  period: {
    created: number;
    resolved: number;
    closed: number;
    reopenedTickets: number;
    reopenEvents: number;
    /** Tickets support declined in the period; never counted as resolved. */
    declined: number;
    /** Tickets declined at line manager approval in the period. */
    approverDeclined: number;
  };
  /** Line manager approval. Decisions count in the period they were made. */
  approvals: {
    awaitingNow: number;
    approved: number;
    declined: number;
    /** No eligible line manager or department head: routed without approval. */
    skippedNoApprover: number;
    /** Pending requests an administrator skipped, by when they did. */
    skippedByAdmin: number;
    /** Support moved a ticket into an approval category. */
    notRequestedMovedBySupport: number;
    /** From submission to decision, for decisions in the period. */
    medianWaitHours: number | null;
  };
  /** Declines in the period by reason category, in the fixed list's order. */
  declines: {
    category: 'OUT_OF_SCOPE' | 'NOT_SUPPORTED' | 'AGAINST_POLICY' | 'OTHER';
    count: number;
  }[];
  resolution: {
    eligibleCycles: number;
    medianHours: number | null;
    p90Hours: number | null;
  };
  trend: { date: string; created: number; resolved: number; closed: number }[];
  aging: { bucket: string; count: number }[];
  groups: Record<
    'categories' | 'tags' | 'regions' | 'departments' | 'combinations',
    { rows: AnalyticsGroup[]; totalGroups: number }
  >;
  teams: {
    rows: {
      name: string;
      scope: string;
      region: string | null;
      open: number;
      awaitingAgent: number;
      eligibleAgents: number;
      resolved: number;
      ticketsPerAgent: number | null;
    }[];
    totalGroups: number;
  };
  expertise: {
    rows: {
      name: string;
      teams: number;
      eligibleAgents: number;
      open: number;
      blocked: number;
      awaitingAgent: number;
    }[];
    totalGroups: number;
  };
}
