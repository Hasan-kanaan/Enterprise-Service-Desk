import assert from 'node:assert/strict'
import test from 'node:test'
import { aiTables, analyticsCsv, everyTable } from '../src/lib/analytics-tables.ts'

const group = (rows = []) => ({ rows, totalGroups: rows.length })
const data = {
  range: { days: 30, from: '2026-11-22T00:00:00Z', to: '2026-12-22T00:00:00Z', timezone: 'UTC' },
  current: { open: 5, awaitingTeam: 5, awaitingAgent: 0, statuses: [{ status: 'NEW', count: 5 }] },
  period: { created: 16, resolved: 3, closed: 3, reopenedTickets: 1, reopenEvents: 2, declined: 2, approverDeclined: 1 },
  approvals: { awaitingNow: 0, approved: 2, declined: 1, skippedNoApprover: 0, skippedByAdmin: 0, notRequestedMovedBySupport: 1, medianWaitHours: null },
  declines: [{ category: 'NOT_SUPPORTED', count: 1 }],
  resolution: { eligibleCycles: 3, medianHours: null, p90Hours: 4 },
  trend: [{ date: '2026-12-20', created: 16, resolved: 3, closed: 3 }],
  aging: [{ bucket: '1 to 3 days', count: 5 }],
  groups: {
    categories: group([{ name: 'Network, outage', archived: true, created: 7, open: 1, reopened: 0 }]),
    tags: group([{ name: '=cmd()', archived: false, created: 1, open: 0, reopened: 1 }]),
    regions: group(),
    departments: group(),
    combinations: group(),
  },
  sla: {
    firstResponse: { total: 10, met: 4 },
    resolution: { total: 1, met: 1 },
    overdueNow: 5,
    priorities: [{ priority: 'HIGH', firstResponseTotal: 0, firstResponseMet: 0, resolutionTotal: 1, resolutionMet: 1, overdueNow: 0 }],
  },
  ratings: { count: 1, average: 2, low: 1, distribution: [1, 2, 3, 4, 5].map((score) => ({ score, count: score === 2 ? 1 : 0 })), teams: group(), categories: group(), agents: group() },
  help: { suggestionOpens: 3, otherOpens: 6, ticketsAvoided: 1, pendingSolved: 0, helpful: 2, notHelpful: 1, suggestionHelpful: 0, suggestionAnswers: 0, totalArticles: 0, articles: [] },
  teams: group([{ name: 'EMEA Service Desk', scope: 'REGION', region: 'EMEA', open: 0, awaitingAgent: 0, eligibleAgents: 0, ticketsPerAgent: null }]),
  expertise: group([{ name: 'Payroll', teams: 0, eligibleAgents: 0, open: 0, blocked: 0, awaitingAgent: 0 }]),
}

const ai = {
  range: data.range,
  chatsKeptDays: 90,
  assistant: { helpful: 3, notHelpful: 1, reasons: [{ reason: 'WRONG', count: 0 }, { reason: null, count: 1 }], answers: 9, searched: 4, unmatched: 2 },
  suggestions: { helpful: 0, notHelpful: 0, reasons: [], given: 5, unsourced: 3 },
}
const unanswered = {
  questions: [{ id: 41, question: '=HYPERLINK("x")', people: 2, lastAskedAt: '2026-12-20T23:30:00Z', answeredBy: null }],
  tickets: [
    { ticketId: 12, title: 'Printer, jams', category: 'Hardware', at: '2026-12-19T10:00:00Z', noSource: true },
    { ticketId: 13, title: 'VPN', category: 'Network', at: '2026-12-19T10:00:00Z', noSource: false },
  ],
}

test('the AI tables hold votes, reasons, use and both lists', () => {
  const tables = aiTables(ai, unanswered)
  const csv = analyticsCsv(tables)
  assert(csv.includes('Assistant answers,75%,4'))
  assert(csv.includes('Suggested solutions,—,0'))
  assert(csv.includes('No reason given,1'))
  assert(csv.includes('Assistant found no article or document,2'))
  assert(csv.includes('Suggested solutions without any source,3'))
  assert(csv.includes(`"'=HYPERLINK(""x"")",2,2026-12-20,—`))
  assert(csv.includes('#12,"Printer, jams",Hardware,2026-12-19,No source found'))
  assert(csv.includes('#13,VPN,Network,2026-12-19,Rated not answered or out of date'))
  const titles = [...everyTable(data), ...tables].map((table) => table.title)
  assert.equal(new Set(titles).size, titles.length)
})

test('the CSV holds the tables of every tab', () => {
  const titles = everyTable(data).map((table) => table.title)
  for (const title of ['Overview', 'Open now, by status', 'Daily volume', 'Categories', 'Departments', 'Response targets', 'Ratings by agent', 'Help articles', 'Workload', 'Specialty cover'])
    assert(titles.includes(title), `missing ${title}`)
  assert.equal(new Set(titles).size, titles.length)
})

test('cells are quoted, and text a spreadsheet would run is made safe', () => {
  const csv = analyticsCsv(everyTable(data))
  assert(csv.includes('"Network, outage (archived)",7,43.8%,1,0'))
  assert(csv.includes("'=cmd(),1,6.3%,0,1"))
  assert(csv.includes('High,— (0 of 0),100% (1 of 1),0'))
  assert(csv.includes('Payroll,0,0,0,0,0,No team covers it'))
})

test('missing values stay empty instead of turning into numbers', () => {
  const csv = analyticsCsv(everyTable(data))
  assert(csv.includes('Median wait,No decisions'))
  assert(csv.includes('Median time to resolve,Not enough data'))
  assert(csv.includes('EMEA Service Desk (EMEA),0,0,0,—'))
  assert(!csv.includes('NaN') && !csv.includes('null'))
})
