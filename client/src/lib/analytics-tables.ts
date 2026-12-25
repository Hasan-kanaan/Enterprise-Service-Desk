import type { MissingArticle, UnsourcedTicket } from '../services/help.service'
import type { AiAnalyticsResponse, AiVotes, AnalyticsGroup, AnalyticsRatings, AnalyticsResponse, RatingGroup } from '../types/analytics'
import { aiFeedbackReasons } from '../types/ai-feedback.ts'

export type AnalyticsCell = {
  text: string
  detail?: string
  href?: string
  tone?: 'danger' | 'warning' | 'info' | 'neutral'
}
export type AnalyticsTable = {
  title: string
  columns: string[]
  rows: AnalyticsCell[][]
  shown?: { count: number; total: number }
}

const NONE = '—'
const cell = (value: number | string): AnalyticsCell => ({
  text: typeof value === 'number' ? value.toLocaleString('en-US') : value,
})
const sentence = (value: string) => value[0].toUpperCase() + value.slice(1).toLowerCase().replaceAll('_', ' ')
export const hours = (value: number | null) =>
  value === null ? 'Not enough data' : `${value.toLocaleString('en-US', { maximumFractionDigits: 1 })} h`
export const share = (part: number, total: number) => (total ? `${Math.round((part / total) * 100)}%` : NONE)
const metOf = (met: number, total: number): AnalyticsCell => ({ text: share(met, total), detail: `${met} of ${total}` })

export const openStatuses = {
  NEW: 'New',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  WAITING_FOR_EMPLOYEE: 'Waiting for employee',
  BLOCKED: 'Blocked',
}
export const declineReasons = {
  OUT_OF_SCOPE: 'Out of scope',
  NOT_SUPPORTED: 'Not supported',
  AGAINST_POLICY: 'Against policy',
  OTHER: 'Other',
}

export const statusCounts = (data: AnalyticsResponse) =>
  Object.entries(openStatuses).map(([status, label]) => ({
    label,
    count: data.current.statuses.find((row) => row.status === status)?.count ?? 0,
  }))
export const declineCounts = (data: AnalyticsResponse) =>
  Object.entries(declineReasons).map(([category, label]) => ({
    label,
    count: data.declines.find((row) => row.category === category)?.count ?? 0,
  }))
export const ageCounts = (data: AnalyticsResponse) => data.aging.map((row) => ({ label: row.bucket, count: row.count }))

export const reasonCounts = ({ reasons }: AiVotes) =>
  [...aiFeedbackReasons, [null, 'No reason given'] as const].map(([reason, label]) => ({
    label,
    count: reasons.find((row) => row.reason === reason)?.count ?? 0,
  }))
export const unsourcedReason = ({ noSource }: UnsourcedTicket) => (noSource ? 'No source found' : 'Rated not answered or out of date')

export function dailyTable(data: AnalyticsResponse): AnalyticsTable {
  return {
    title: 'Daily volume',
    columns: ['Date', 'Created', 'Resolved', 'Closed'],
    rows: data.trend.map((row) => [cell(row.date), cell(row.created), cell(row.resolved), cell(row.closed)]),
  }
}

function groupTable(title: string, label: string, group: { rows: AnalyticsGroup[]; totalGroups: number }, created: number): AnalyticsTable {
  return {
    title,
    columns: [label, 'Created', 'Share', 'Open now', 'Reopened'],
    shown: { count: group.rows.length, total: group.totalGroups },
    rows: group.rows.map((row) => [
      { text: row.name, detail: row.archived ? 'archived' : undefined },
      cell(row.created),
      cell(created ? `${((row.created / created) * 100).toFixed(1)}%` : NONE),
      cell(row.open),
      cell(row.reopened),
    ]),
  }
}

export function groupTables({ groups, period }: AnalyticsResponse) {
  return {
    categories: groupTable('Categories', 'Category', groups.categories, period.created),
    tags: groupTable('Tags', 'Tag', groups.tags, period.created),
    regions: groupTable('Regions', 'Region', groups.regions, period.created),
    departments: groupTable('Departments', 'Department', groups.departments, period.created),
    combinations: groupTable('Category and tag', 'Category and tag', groups.combinations, period.created),
  }
}

export function targetsTable({ sla }: AnalyticsResponse): AnalyticsTable | null {
  if (!sla) return null
  const tones = { CRITICAL: 'danger', HIGH: 'warning', MEDIUM: 'info', LOW: 'neutral' } as const
  return {
    title: 'Response targets',
    columns: ['Priority', 'First reply on time', 'Resolved on time', 'Overdue now'],
    rows: sla.priorities.map((row) => [
      { text: sentence(row.priority), tone: tones[row.priority] },
      metOf(row.firstResponseMet, row.firstResponseTotal),
      metOf(row.resolutionMet, row.resolutionTotal),
      cell(row.overdueNow),
    ]),
  }
}

export function ratingTables(ratings: AnalyticsRatings): AnalyticsTable[] {
  const table = (label: string, group: { rows: RatingGroup[]; totalGroups: number }): AnalyticsTable => ({
    title: `Ratings by ${label}`,
    columns: [sentence(label), 'Ratings', 'Average', 'Low (1 or 2 stars)'],
    shown: { count: group.rows.length, total: group.totalGroups },
    rows: group.rows.map((row) => [cell(row.name), cell(row.count), cell(row.average.toFixed(2)), cell(row.low)]),
  })
  return [table('team', ratings.teams), table('category', ratings.categories), table('agent', ratings.agents)]
}

export function articlesTable({ help }: AnalyticsResponse): AnalyticsTable {
  return {
    title: 'Help articles',
    columns: ['Article', 'From suggestions', 'Other opens', 'Helpful', 'Tickets avoided'],
    shown: { count: help.articles.length, total: help.totalArticles },
    rows: help.articles.map((row) => [
      { text: row.title, href: `/help/${row.id}` },
      cell(row.suggestionOpens),
      cell(row.otherOpens),
      cell(share(row.helpful, row.helpful + row.notHelpful)),
      cell(row.ticketsAvoided),
    ]),
  }
}

export function workloadTable({ teams }: AnalyticsResponse): AnalyticsTable {
  return {
    title: 'Workload',
    columns: ['Team', 'Open', 'Without an agent', 'Agents', 'Tickets per agent'],
    shown: { count: teams.rows.length, total: teams.totalGroups },
    rows: teams.rows.map((row) => [
      { text: row.name, detail: row.scope === 'GLOBAL' ? 'Global' : row.region ?? 'Region unavailable' },
      cell(row.open),
      cell(row.awaitingAgent),
      cell(row.eligibleAgents),
      cell(row.ticketsPerAgent ?? NONE),
    ]),
  }
}

export function specialtyTable({ expertise }: AnalyticsResponse): AnalyticsTable {
  return {
    title: 'Specialty cover',
    columns: ['Specialty', 'Teams', 'Specialists', 'Open', 'Blocked', 'Without an agent', 'To check'],
    shown: { count: expertise.rows.length, total: expertise.totalGroups },
    rows: expertise.rows.map((row) => [
      cell(row.name),
      cell(row.teams),
      cell(row.eligibleAgents),
      cell(row.open),
      cell(row.blocked),
      cell(row.awaitingAgent),
      row.open > 0 && row.eligibleAgents === 0
        ? { text: 'Open work, no specialist', tone: 'danger' }
        : row.teams === 0
          ? { text: 'No team covers it', tone: 'warning' }
          : cell(NONE),
    ]),
  }
}

const pairs = (title: string, entries: [string, number | string][]): AnalyticsTable => ({
  title,
  columns: ['Measure', 'Value'],
  rows: entries.map(([label, value]) => [cell(label), cell(value)]),
})
const counts = (title: string, rows: { label: string; count: number }[]) =>
  pairs(title, rows.map((row) => [row.label, row.count]))

export function everyTable(data: AnalyticsResponse): AnalyticsTable[] {
  const { current, period, approvals, resolution, ratings, help } = data
  const targets = targetsTable(data)
  return [
    pairs('Overview', [
      ['Open now', current.open],
      ['Created', period.created],
      ['Resolved', period.resolved],
      ['Closed', period.closed],
      ['Declined', period.declined],
    ]),
    counts('Open now, by status', statusCounts(data)),
    counts('Open now, by age', ageCounts(data)),
    counts('Declined, by reason', declineCounts(data)),
    pairs('Line manager approval', [
      ['Waiting now', approvals.awaitingNow],
      ['Approved', approvals.approved],
      ['Declined', approvals.declined],
      ['Median wait', approvals.medianWaitHours === null ? 'No decisions' : hours(approvals.medianWaitHours)],
      ['Skipped, nobody could approve', approvals.skippedNoApprover],
      ['Skipped by an administrator', approvals.skippedByAdmin],
      ['Moved in by support', approvals.notRequestedMovedBySupport],
    ]),
    dailyTable(data),
    ...Object.values(groupTables(data)),
    ...(targets ? [targets] : []),
    pairs('Resolution and reopening', [
      ['Median time to resolve', hours(resolution.medianHours)],
      ['90% resolved within', hours(resolution.p90Hours)],
      ['Resolved, counted', resolution.eligibleCycles],
      ['Tickets reopened', period.reopenedTickets],
      ['Times reopened', period.reopenEvents],
    ]),
    counts('Ratings', [...ratings.distribution].reverse().map((row) => ({ label: `${row.score} ${row.score === 1 ? 'star' : 'stars'}`, count: row.count }))),
    ...ratingTables(ratings),
    pairs('Help article use', [
      ['Tickets avoided', help.ticketsAvoided],
      ['Opens from suggestions', help.suggestionOpens],
      ['Other opens', help.otherOpens],
      ['Found helpful', share(help.helpful, help.helpful + help.notHelpful)],
    ]),
    articlesTable(data),
    pairs('Waiting for a team or agent', [
      ['Open tickets without a team', current.awaitingTeam],
      ['With a team, without an agent', current.awaitingAgent],
    ]),
    workloadTable(data),
    specialtyTable(data),
  ]
}

export function aiTables(
  { assistant, suggestions, range }: AiAnalyticsResponse,
  { questions, tickets }: { questions: MissingArticle[]; tickets: UnsourcedTicket[] },
): AnalyticsTable[] {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: range.timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const day = (value: string) => cell(format.format(new Date(value)))
  return [
    {
      title: 'Votes on AI answers',
      columns: ['Answers', 'Found helpful', 'Votes'],
      rows: [
        ['Assistant answers', assistant] as const,
        ['Suggested solutions', suggestions] as const,
      ].map(([label, { helpful, notHelpful }]) => [cell(label), cell(share(helpful, helpful + notHelpful)), cell(helpful + notHelpful)]),
    },
    counts('Not helpful: assistant answers', reasonCounts(assistant)),
    counts('Not helpful: suggested solutions', reasonCounts(suggestions)),
    pairs('AI use', [
      ['Assistant answers given', assistant.answers],
      ['Assistant answers that searched', assistant.searched],
      ['Assistant found no article or document', assistant.unmatched],
      ['Suggested solutions given', suggestions.given],
      ['Suggested solutions without any source', suggestions.unsourced],
    ]),
    {
      title: 'Asked in the assistant',
      columns: ['Question', 'People', 'Last asked', 'Answered by'],
      rows: questions.map((row) => [cell(row.question), cell(row.people), day(row.lastAskedAt), cell(row.answeredBy?.title ?? NONE)]),
    },
    {
      title: 'Tickets where the AI had no source',
      columns: ['Ticket', 'Title', 'Category', 'When', 'Why'],
      rows: tickets.map((row) => [cell(`#${row.ticketId}`), cell(row.title), cell(row.category), day(row.at), cell(unsourcedReason(row))]),
    },
  ]
}

const csvCell = (text: string) => {
  const value = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export function analyticsCsv(tables: AnalyticsTable[]) {
  const lines = tables.flatMap((table) => [
    csvCell(table.title),
    table.columns.map(csvCell).join(','),
    ...table.rows.map((row) => row.map(({ text, detail }) => csvCell(detail ? `${text} (${detail})` : text)).join(',')),
    '',
  ])
  return `\ufeff${lines.join('\r\n')}`
}
