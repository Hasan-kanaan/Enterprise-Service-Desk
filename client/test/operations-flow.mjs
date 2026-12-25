import { watcherFixture } from './watcher-fixture.mjs'
import { createA11y } from './a11y.mjs'
import { cleanUp } from './cleanup.mjs'
import { startBrowser } from './browser.mjs'
import { recordOutput, saveFailure } from './failure-report.mjs'
import { createDroppedRequests, droppedRequestsSettled } from './dropped-requests.mjs'
import { operationsVisual } from './visual-stabilization.mjs'
import { revalidatePage } from './revalidation.mjs'
import { operationsPolish } from './ui-polish.mjs'
import { analyticsFixture, analyticsBrowser } from './analytics-browser.mjs'
import { helpFixture } from './help-fixture.mjs'
import { helpBrowser } from './help-browser.mjs'
const analytics = analyticsFixture()
import { pageFixture, numberedFixture, historyFixture } from './list-fixture.mjs'
import assert from 'node:assert/strict'
import { communicationFixture, submission } from './communication-fixture.mjs'
import { ticketChangesFixture } from './ticket-changes-fixture.mjs'
import { notificationFixture } from './notification-fixture.mjs'
import { notificationSocketFixture } from './notification-socket-fixture.mjs'
const notifications = notificationFixture()
const liveNotifications = notificationSocketFixture()
const communication = communicationFixture()
import { spawn } from 'node:child_process'
import {
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
const a11y = createA11y('operations', () => user.role)

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const preview = spawn(
  process.execPath,
  [
    join(root, 'node_modules/vite/bin/vite.js'),
    'preview',
    '--host',
    '127.0.0.1',
    '--port',
    '3000',
    '--strictPort',
  ],
  { cwd: root, windowsHide: true, stdio: 'pipe' },
)
const serverLog = recordOutput(preview)
let previewFailure = ''
preview.stderr.on('data', (data) => {
  previewFailure += data.toString()
})
const browser = startBrowser({ prefix: 'eds-browser-', args: ['--window-size=1440,1050'] })
let socket
let serial = 0
const pending = new Map()
const browserErrors = []
const requests = []
const savedViews = []
const templates = []
const bulkCalls = []
const statusBodies = []
const linkCalls = []
let lastTicketList = null
const mutations = []
const ticketChanges = ticketChangesFixture()
const help = helpFixture()
const suggested = { item: null }
let user = {
  id: 20,
  displayName: 'Sara',
  role: 'MANAGER',
  email: 'sara@example.test',
}
let refreshCount = 0,
  expired = false,
  loggedIn = true,
  conflict = false,
  failure = false,
  forbidden = false
const options = {
  categories: [{ id: 4, name: 'Network' }],
  regions: [{ id: 2, name: 'Beirut' }],
  departments: [{ id: 3, name: 'Operations' }],
  tags: [{ id: 7, name: 'VPN' }],
}
const people = [
  { id: 20, displayName: 'Sara' },
  { id: 21, displayName: 'Omar', department: 'Operations', region: null },
  { id: 22, displayName: 'Rana' },
  { id: 31, displayName: 'Ali', department: 'Operations', region: 'Beirut' },
  { id: 32, displayName: 'Layla' },
  { id: 33, displayName: 'Mohammad' },
]
const teams = [
  {
    id: 8,
    name: 'Network support',
    scope: 'REGION',
    managers: [20, 22],
    agents: people.filter((p) => [31, 32].includes(p.id)),
  },
  { id: 9, name: 'Infrastructure', scope: 'GLOBAL', managers: [21], agents: people.filter((p) => p.id === 33) },
  { id: 10, name: 'Field support', scope: 'REGION', managers: [20], agents: people.filter((p) => p.id === 33) },
]
const now = '2026-09-22T08:00:00.000Z'
// The assignment board's team cap; lowered to exercise "search to find others".
let boardCap = Infinity
const person = (id) => people.find((p) => p.id === id) ?? null
const teamOf = (id) => teams.find((t) => t.id === id) ?? null
const shortTeam = (id) => { const team = teamOf(id); return team && { id: team.id, name: team.name } }
const owners = (ticket) => ({ team: shortTeam(ticket.assignedTeamId), agent: person(ticket.assignedAgentId) })
const ownership = (ticket) => ({ ...owners(ticket), managers: (teamOf(ticket.assignedTeamId)?.managers ?? []).map(person) })
const named = (ticket) => ({ ...ticket, assignedTeam: shortTeam(ticket.assignedTeamId), assignedAgent: person(ticket.assignedAgentId), helpingTeams: helpingTeams(ticket).map(({ id, name }) => ({ id, name })), mergedInto: mergedInto(ticket) })
const cycle = (ticket, sequenceNumber = 1) => ({
  id: ticket.id * 10 + sequenceNumber,
  sequenceNumber,
  type: sequenceNumber === 1 ? 'ORIGINAL' : 'REOPENED',
  isCurrent: true,
  isEnded: false,
  startedAt: now,
  startedBy: person(20),
  startReason: sequenceNumber === 1 ? null : 'Issue returned',
  startDisposition: null,
  outcome: null,
  endedAt: null,
  endedBy: null,
  closedAt: null,
  closedBy: null,
  resolutionSummary: null,
  ownership: { ...owners(ticket), basis: 'CURRENT', capturedAt: null },
})
const makeTicket = (id, title, team = 8, agent = 31) => ({
  id,
  title,
  description: 'Investigate the reported issue.',
  categoryId: 4,
  tagIds: [7],
  allRegions: true,
  allDepartments: true,
  affectedRegionIds: [],
  affectedDepartmentIds: [],
  priority: 'MEDIUM',
  status: agent ? 'IN_PROGRESS' : 'NEW',
  requesterId: 10,
  assignedTeamId: team,
  assignedAgentId: agent,
  createdAt: now,
  updatedAt: now,
  resolvedAt: null,
  closedAt: null,
})
const watcherPeople = watcherFixture()
const noticeOf = (t) => (['BLOCKED', 'WAITING_FOR_EMPLOYEE'].includes(t.status) ? (t.notice ?? null) : null)
const event = (id, ticketId, own) => ({ id, ticketId, createdAt: now, kind: 'CHANGED', reason: null, changedBy: null, subtask: null, status: null, priority: null, team: null, agent: null, mergedInto: null, ...own })
const events = [
  event(9, 143, { changedBy: { id: 31, displayName: 'Ali' }, status: { from: 'IN_PROGRESS', to: 'BLOCKED' }, reason: 'The new switch arrives on Monday.' }),
  event(8, 143, { changedBy: { id: 31, displayName: 'Ali' }, kind: 'SUBTASK_CREATED', subtask: { id: 602, title: 'Delegated firewall check' }, status: { from: null, to: 'TODO' }, team: { from: null, to: { id: 9, name: 'Infrastructure' } }, agent: { from: null, to: { id: 33, displayName: 'Mohammad' } } }),
  event(7, 143, { changedBy: { id: 20, displayName: 'Sara' }, priority: { from: 'LOW', to: 'MEDIUM' } }),
  event(6, 143, { changedBy: { id: 31, displayName: 'Ali' }, status: { from: 'NEW', to: 'ASSIGNED' }, agent: { from: null, to: { id: 31, displayName: 'Ali' } } }),
  event(5, 143, { changedBy: { id: 21, displayName: 'Omar' }, team: { from: { id: 9, name: 'Infrastructure' }, to: { id: 8, name: 'Network support' } }, reason: 'This is about the office network, not the servers.' }),
  event(4, 143, { kind: 'TICKET_CREATED', changedBy: { id: 10, displayName: 'Maya' }, status: { from: null, to: 'NEW' }, team: { from: null, to: { id: 9, name: 'Infrastructure' } } }),
  ...Array.from({ length: 30 }, (_, index) => event(500 - index, 145, { changedBy: { id: 33, displayName: 'Mohammad' }, priority: { from: 'LOW', to: index % 2 ? 'HIGH' : 'MEDIUM' } })),
]
const tickets = [
  makeTicket(142, 'VPN without a team', null, null),
  makeTicket(143, 'Owned network issue'),
  makeTicket(144, 'Private infrastructure issue', 9, 33),
  makeTicket(145, 'Former Ali assignment', 9, 33),
  makeTicket(146, 'Printer offline', 8, null),
]
const history = Object.fromEntries(
  tickets.map((ticket) => [ticket.id, [cycle(ticket)]]),
)
history[143][0].isCurrent = false
history[143][0].isEnded = true
history[143][0].outcome = 'RESOLVED'
history[143][0].endedAt = now
history[143].unshift(cycle(tickets[1], 2))
const makeTask = (
  id,
  ticketId,
  title,
  team = 8,
  agent = 31,
  cycleId = history[ticketId][0].id,
) => ({
  id,
  ticketId,
  createdInCycleId: cycleId,
  title,
  description: 'Authorized subtask content',
  status: 'TODO',
  assignedTeamId: team,
  assignedAgentId: agent,
  completedAt: null,
  completedById: null,
  createdAt: now,
  updatedAt: now,
})
const subtasks = [
  makeTask(601, 143, 'Current diagnostics'),
  makeTask(602, 143, 'Delegated firewall check', 9, 33),
  makeTask(603, 143, 'Original investigation task', 8, 31, 1431),
  makeTask(604, 144, 'Private parent delegated work', 8, 31),
]
const terminal = (t) => ['RESOLVED', 'CLOSED', 'CANCELLED'].includes(t.status)
const support = () => ['AGENT', 'MANAGER'].includes(user.role)
const staffRole = () => support() || ['ADMIN', 'SUPER_ADMIN'].includes(user.role)
const isIn = (team, id) => !!team && (team.managers.includes(id) || team.agents.some((agent) => agent.id === id))
const myTeams = () => (support() ? teams.filter((team) => isIn(team, user.id)) : [])
const inMyTeams = (id) => myTeams().some((team) => team.id === id)
const manages = (t) => {
  const managers = [...(teamOf(t.assignedTeamId)?.managers ?? []), ...helpingTeams(t).flatMap((team) => team.managers.map(({ id }) => id))]
  return user.role === 'MANAGER' && (!managers.length || managers.includes(user.id))
}
const helps = (t) => !terminal(t) && subtasks.some((s) => s.ticketId === t.id && s.assignedAgentId === user.id && s.createdInCycleId === history[t.id][0].id)
const currentSubtasks = (t) => subtasks.filter((s) => s.ticketId === t.id && s.createdInCycleId === history[t.id]?.[0].id && s.status !== 'CANCELLED')
const helpingTeams = (t) =>
  [...new Set(currentSubtasks(t).map((s) => s.assignedTeamId))]
    .filter((id) => id !== null && id !== t.assignedTeamId)
    .map((id) => ({ ...shortTeam(id), managers: teamOf(id).managers.map(person) }))
const followsAnother = (t) => !!t.mergedIntoId && !terminal(t)
const requesterOf = (t) => t.requester ?? { id: t.requesterId, displayName: 'Maya' }
const summaryOf = (t) => ({ id: t.id, title: t.title, status: t.status })
const mergedInto = (t) => {
  const main = tickets.find((item) => item.id === t.mergedIntoId)
  return main ? summaryOf(main) : null
}
const mergedTickets = (t) => tickets.filter((item) => item.mergedIntoId === t.id).map((item) => ({ ...summaryOf(item), requester: requesterOf(item) }))
const openSubtaskList = (t) =>
  currentSubtasks(t)
    .filter((s) => ['TODO', 'IN_PROGRESS'].includes(s.status))
    .map((s) => ({ id: s.id, title: s.title, team: shortTeam(s.assignedTeamId), agent: person(s.assignedAgentId) }))
const refuseOpen = (open) => [409, { statusCode: 409, error: 'Conflict', code: 'OPEN_SUBTASKS', message: 'These subtasks aren’t finished yet.', subtasks: open }]
const inQueue = {
  unassigned: (t) => t.status === 'NEW' && t.assignedTeamId === null,
  team: (t) => inMyTeams(t.assignedTeamId) || (!terminal(t) && helpingTeams(t).some((team) => inMyTeams(team.id))),
  assigned: (t) => t.assignedAgentId === user.id || helps(t),
}
communication.mergedInto = (ticket) => mergedTickets(ticket).filter((item) => !terminal(item))
const homeQueue = () => inQueue[user.role === 'MANAGER' ? 'team' : 'assigned']
const taskListed = (s) =>
  s.assignedAgentId === user.id ||
  (user.role === 'MANAGER'
    ? inMyTeams(s.assignedTeamId) || inMyTeams(tickets.find((t) => t.id === s.ticketId).assignedTeamId)
    : s.assignedAgentId === null && inMyTeams(s.assignedTeamId))
function taskView(s) {
  return {
    ...s,
    assignedAgent: person(s.assignedAgentId),
    assignedTeam: shortTeam(s.assignedTeamId),
    completedBy: person(s.completedById),
  }
}
function permissions(t) {
  const active = !terminal(t) && support() && !followsAnother(t),
    manager = manages(t),
    requester = t.requesterId === user.id
  const transitions = {
    NEW: [],
    ASSIGNED: ['IN_PROGRESS'],
    IN_PROGRESS: ['WAITING_FOR_EMPLOYEE', 'BLOCKED', 'RESOLVED'],
    WAITING_FOR_EMPLOYEE: ['IN_PROGRESS'],
    BLOCKED: ['IN_PROGRESS'],
    RESOLVED: manager || requester ? ['CLOSED'] : [],
    CLOSED: [],
    CANCELLED: [],
  }
  const statuses = support() && !followsAnother(t) ? transitions[t.status] : []
  return {
    edit: active,
    take: active && t.assignedAgentId === null && myTeams().length > 0,
    assign: active,
    createSubtask: active,
    unmerge: support() && followsAnother(t),
    close: statuses.includes('CLOSED'),
    reopen: (manager || requester) && ['RESOLVED', 'CLOSED'].includes(t.status),
    decline: active && manager,
    setPriority: active && manager,
    statuses,
  }
}

async function selectAttachment(selector, name) {
  await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); const transfer = new DataTransfer(); transfer.items.add(new File(['service desk'], ${JSON.stringify(name)}, { type: 'text/plain' })); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`)
}

function response(request) {
  const url = new URL(request.url),
    path = url.pathname,
    body = submission(request).body
  requests.push(`${request.method} ${path}`)
  if (/^\/tickets\/\d+\/attachments$/.test(path)) return [200, []]
  if (/^\/tickets\/attachments\/\d+\/download$/.test(path)) return [200, { file: 'downloaded' }]
  if (path === '/auth/setup/status') return [200, { available: false }]
  if (path === '/auth/refresh') {
    refreshCount++
    return loggedIn
      ? [201, { accessToken: `token-${refreshCount}`, user }]
      : [401, { message: 'Inactive account' }]
  }
  if (expired) {
    expired = false
    return [401, { message: 'Token expired' }]
  }
  if (!loggedIn) return [401, { message: 'Inactive account' }]
  if (path === '/announcements/active') return [200, { announcements: [] }]
  if (path.startsWith('/notifications')) return notifications.respond(request, user.id)
  if (path.startsWith('/help/')) return help.respond(request, user)
  if (failure) return [503, { message: 'Service temporarily unavailable' }]
  if (path === '/analytics') return analytics.respond(request)
  if (path === '/analytics/ai') return analytics.respondAi(request)
  if (path === '/my-work-history') {
    const page = Number(url.searchParams.get('page') || 1)
    const contribution = user.role === 'MANAGER' ? 'ENDED_WORK' : 'PRIMARY_AGENT'
    let rows = Array.from({ length: 27 }, (_, i) => ({
      kind: i === 0 ? 'SUBTASK' : 'CYCLE', id: 700 + i, ticketId: i === 1 ? 143 : 800 + i,
      cycleId: 900 + i, sequenceNumber: i + 1, cycleType: 'REOPENED', outcome: 'RESOLVED',
      activityAt: '2026-09-22T08:00:00.000Z', contributions: [i === 0 ? 'COMPLETED_SUBTASK' : contribution],
      subtaskTitle: i === 0 ? 'Completed VPN verification' : null, subtaskStatus: i === 0 ? 'COMPLETED' : null,
      canOpenTicket: i === 1,
    }))
    if (url.searchParams.get('contribution')) rows = rows.filter(row => row.contributions.includes(url.searchParams.get('contribution')))
    if (url.searchParams.get('from')) rows = rows.filter(row => row.activityAt >= url.searchParams.get('from'))
    if (url.searchParams.get('to')) rows = rows.filter(row => row.activityAt <= url.searchParams.get('to'))
    return [200, { items: rows.slice((page - 1) * 25, page * 25), page, pageSize: 25, total: rows.length }]
  }
  if (path === '/ticket-options') return [200, options]
  if (path === '/ticket-options/teams') return [200, teams.map(({ id, name }) => ({ id, name }))]
  if (path === '/ticket-options/people') {
    const id = Number(url.searchParams.get('id'))
    const search = (url.searchParams.get('search') ?? '').toLowerCase()
    return [200, people.filter((p) => (id ? p.id === id : search.length >= 2 && p.displayName.toLowerCase().includes(search)))]
  }
  if (path === '/ticket-workspace') return [200, { teams: myTeams().map(({ id, name }) => ({ id, name })) }]
  if (path === '/ticket-workspace/home') {
    const active = tickets.filter(t => homeQueue()(t) && !terminal(t))
    const none = { count: 0, items: [] }
    return [200, {
      open: active.length,
      unassigned: tickets.filter(inQueue.unassigned).length,
      overdue: none,
      dueToday: none,
      waiting: none,
      recent: { count: active.length, items: active.slice(0, 5).map(named) },
      rating: { days: 30, count: 3, average: 4.33 },
    }]
  }
  if (path === '/tickets/summary') return [200, { counts: [tickets.filter(t => homeQueue()(t) && !terminal(t)).length, 1, 1] }]
  const watcherAnswer = watcherPeople.respond(request, tickets, user.id)
  if (watcherAnswer) return watcherAnswer
  const linksPath = path.match(/^\/tickets\/(\d+)\/links$/)
  if (linksPath) {
    const id = Number(linksPath[1])
    if (request.method === 'POST') {
      linkCalls.push({ id, ...body })
      return [201, { id: 900 + linkCalls.length }]
    }
    const incident = id === 142
    return [200, {
      links: incident ? [{ id: 1, kind: 'CAUSES', ticket: { id: 143, title: 'Affected printer', status: 'IN_PROGRESS' }, canRemove: true, createdAt: '2026-09-22T08:00:00.000Z' }] : [],
      canLink: support(),
      incident: { affected: incident ? 1 : 0, resolvable: incident ? 1 : 0 },
    }]
  }
  if (path === '/tickets/bulk/teams') return [200, { teams: teams.map(({ id, name }) => ({ id, name })) }]
  if (path === '/tickets/bulk' && request.method === 'POST') {
    bulkCalls.push(body)
    const results = body.tickets.map((t, index) => index === 0 ? { id: t.id, ok: true } : { id: t.id, ok: false, message: 'You do not have permission to modify this ticket' })
    return [200, { results, succeeded: 1, failed: results.length - 1 }]
  }
  if (path === '/reply-templates') {
    if (request.method === 'GET') return [200, { placeholders: ['requester.firstName', 'ticket.number'], personal: templates, teams: [] }]
    const template = { id: 7000 + templates.length, teamId: null, title: body.title, body: body.body, setStatus: body.setStatus ?? null, updatedAt: '2026-09-22T08:00:00.000Z', updatedBy: null }
    templates.push(template)
    return [201, template]
  }
  const rendering = path.match(/^\/tickets\/(\d+)\/reply-templates\/(\d+)\/render$/)
  if (rendering) {
    const template = templates.find(t => t.id === Number(rendering[2]))
    if (!template) return [404, {}]
    const target = tickets.find(t => t.id === Number(rendering[1]))
    return [200, { body: template.body.replace('{{ticket.number}}', `#${rendering[1]}`), setStatus: template.setStatus, statusAllowed: !!target && !!template.setStatus && permissions(target).statuses.includes(template.setStatus) }]
  }
  if (path === '/ticket-views') {
    if (request.method === 'GET') return [200, savedViews.filter(v => v.page === url.searchParams.get('page'))]
    const view = { id: 9000 + savedViews.length, ...body, updatedAt: '2026-09-22T08:00:00.000Z' }
    savedViews.push(view)
    return [201, view]
  }
  if (/^\/ticket-views\/\d+$/.test(path)) {
    const index = savedViews.findIndex(v => v.id === Number(path.split('/')[2]))
    if (index < 0) return [404, {}]
    if (request.method === 'DELETE') return [200, savedViews.splice(index, 1)[0]]
    Object.assign(savedViews[index], body)
    return [200, savedViews[index]]
  }
  if (path === '/tickets' && request.method === 'GET') {
    lastTicketList = url.searchParams
    const queue = url.searchParams.get('queue')
    for (const old of ['assignedManagerId', 'intake', 'primary', 'collaboration', 'mine'])
      if (url.searchParams.has(old) || queue === old) throw Error(`The server no longer knows ${old}`)
    const filters = [['teamId', 'assignedTeamId'], ['assignedAgentId', 'assignedAgentId'], ['requesterId', 'requesterId']]
    const wanted = (t) =>
      filters.every(([param, field]) => !url.searchParams.has(param) || t[field] === Number(url.searchParams.get(param))) &&
      (!url.searchParams.has('noAgent') || t.assignedAgentId === null)
    if (queue === 'all') return [200, numberedFixture(tickets.map(named).filter(wanted), url)]
    const rows = tickets.filter((t) => !t.mergedIntoId && inQueue[queue](t) && wanted(t)).map((t) => ({ ...named(t), stale: !terminal(t), isCurrentCollaborator: helps(t) }))
    return [200, numberedFixture(rows, url)]
  }
  if (path === '/tickets/subtasks') return [200, pageFixture(subtasks.filter(s => taskListed(s) && (!url.searchParams.has('currentWork') || (['TODO', 'IN_PROGRESS'].includes(s.status) && s.createdInCycleId === history[s.ticketId][0].id && !terminal(tickets.find(t => t.id === s.ticketId))))).map(taskView), url)]
  if (/^\/tickets\/\d+\/knowledge-suggestions\/latest$/.test(path)) return [200, { suggestion: suggested.item }]
  if (suggested.item && path === `/tickets/143/knowledge-suggestions/${suggested.item.id}/feedback`) {
    suggested.item.myFeedback = request.method === 'DELETE' ? null : { helpful: body.helpful, reason: body.reason ?? null }
    return request.method === 'DELETE' ? [204, null] : [200, suggested.item.myFeedback]
  }
  const boardMatch = path.match(/^\/ticket-workspace\/tickets\/(\d+)\/assignment-board$/)
  if (boardMatch) {
    const t = tickets.find((t) => t.id === Number(boardMatch[1]))
    if (!t || !staffRole()) return [404, { message: 'Ticket not found' }]
    if (!permissions(t).assign) return [403, { message: 'Forbidden' }]
    const teamSearch = (url.searchParams.get('team') ?? '').toLowerCase()
    const matching = teams.filter((team) => team.name.toLowerCase().includes(teamSearch))
    const eligible = matching.slice(0, boardCap)
    return [200, {
      teamsTruncated: eligible.length < matching.length,
      ticket: { id: t.id, category: 'Network', categorySpecialties: [], assignedTeamId: t.assignedTeamId, assignedAgentId: t.assignedAgentId },
      teams: eligible.map((team) => ({
        id: team.id, name: team.name, scope: team.scope, region: null, specialties: [], matchCount: 0,
        openTickets: 0, agentsTruncated: false,
        agents: [...team.managers.map((id) => ({ ...person(id), isManager: true })), ...team.agents.map((a) => ({ ...a, isManager: false }))].map((a) => ({
          id: a.id, displayName: a.displayName, isManager: a.isManager, specialties: [], matchCount: 0,
          openTickets: tickets.filter((item) => item.assignedAgentId === a.id && !terminal(item)).length, inProgressTickets: 0,
        })),
      })),
    }]
  }
  const lookup = path.match(/^\/ticket-workspace\/(tickets|subtasks)\/(\d+)\/people$/)
  if (lookup) {
    const search = (url.searchParams.get('search') ?? '').toLowerCase()
    assert(['primary', 'subtask'].includes(url.searchParams.get('purpose')))
    const candidates = people.filter((p) => isIn(teamOf(Number(url.searchParams.get('teamId'))), p.id))
    return [200, search ? candidates.filter(p => p.displayName.toLowerCase().includes(search)).slice(0, 20) : []]
  }
  const submatch = path.match(
    /^\/(?:ticket-workspace|tickets)\/subtasks\/(\d+)(\/take)?$/,
  )
  if (submatch) {
    const s = subtasks.find((item) => item.id === Number(submatch[1]))
    if (!s || !support()) return [404, { message: 'Subtask not found' }]
    const t = tickets.find((t) => t.id === s.ticketId),
      historical = s.createdInCycleId !== history[t.id][0].id,
      frozen = historical || terminal(t),
      unfinished = ['TODO', 'IN_PROGRESS'].includes(s.status)
    if (submatch[2]) {
      mutations.push({ path, body })
      if (s.assignedAgentId !== null) return [409, { message: `${person(s.assignedAgentId).displayName} already has this subtask` }]
      assert(!frozen && unfinished && inMyTeams(s.assignedTeamId))
      s.assignedAgentId = user.id
      return [200, s]
    }
    if (request.method === 'GET')
      return [
        200,
        {
          subtask: taskView(s),
          parentVisible: true,
          historical,
          frozen,
          permissions: {
            edit: !frozen,
            assign: !frozen,
            take: !frozen && unfinished && s.assignedAgentId === null && inMyTeams(s.assignedTeamId),
          },
          teams: frozen ? [] : teams.map(({ id, name }) => ({ id, name })),
        },
      ]
    mutations.push({ path, body })
    if (conflict) {
      conflict = false
      return [409, { message: 'Stale work' }]
    }
    assert(!frozen)
    if (body.assignedAgentId) assert(isIn(teamOf(body.assignedTeamId), body.assignedAgentId))
    Object.assign(s, body)
    s.completedAt = s.status === 'COMPLETED' ? now : null
    s.completedById = s.status === 'COMPLETED' ? user.id : null
    return [200, s]
  }
  const cycleTasks = path.match(/^\/tickets\/(\d+)\/history\/(\d+)\/subtasks$/)
  if (cycleTasks) return [200, pageFixture(subtasks.filter(s => s.ticketId === Number(cycleTasks[1]) && s.createdInCycleId === Number(cycleTasks[2])).map(taskView), url)]
  const communicationTicket = tickets.find(t => t.id === Number(path.split('/')[2]))
  if (communicationTicket && /\/(messages|internal-notes)/.test(path))
    return communication.respond(request, communicationTicket, history[communicationTicket.id][0], user, staffRole(), support(), staffRole())
  const match = path.match(
    /^\/(?:ticket-workspace\/)?tickets\/(\d+)(?:\/(history|changes|events|merge|take|assignment|status|reopen|subtasks))?$/,
  )
  if (match) {
    const t = tickets.find((t) => t.id === Number(match[1]))
    if (!t || !staffRole()) return [404, { message: 'Ticket not found' }]
    const viewing = !support()
    const p = permissions(t)
    if (path.startsWith('/ticket-workspace/')) {
      const all = p.assign ? teams.map(({ id, name }) => ({ id, name })) : []
      return [200, { permissions: p, myTeams: p.assign ? myTeams().map(({ id, name }) => ({ id, name })) : [], teams: all, subtaskTeams: all }]
    }
    if (match[2] === 'events') {
      if (!staffRole()) return [403, { message: 'Only support staff can read the history' }]
      const all = events.filter((event) => event.ticketId === t.id)
      const from = Number(url.searchParams.get('cursor') ?? 0)
      return [200, { items: all.slice(from, from + 25), hasMore: all.length > from + 25, nextCursor: all.length > from + 25 ? String(from + 25) : null }]
    }
    if (match[2] === 'merge') {
      mutations.push({ path, method: request.method, body })
      if (request.method === 'DELETE') {
        assert(p.unmerge)
        t.mergedIntoId = null
        return [200, t]
      }
      assert(p.assign)
      const open = openSubtaskList(t)
      if (open.length && !body.openSubtasksConfirmed) return refuseOpen(open)
      for (const { id } of open) subtasks.find((s) => s.id === id).status = 'CANCELLED'
      const main = tickets.find((item) => item.id === body.intoTicketId)
      if (!main) return [404, { message: `Ticket #${body.intoTicketId} doesn't exist or you can't see it.` }]
      t.mergedIntoId = main.id
      return [201, t]
    }
    if (match[2] === 'changes') return [200, ticketChanges.page(t.id, url)]
    if (match[2] === 'history') {
      const page = historyFixture(history[t.id], url)
      const cycleIds = page.cycles.map(c => c.id)
      const taskPage = pageFixture(subtasks.filter(s => s.ticketId === t.id && cycleIds.includes(s.createdInCycleId)), new URL('http://fixture/'))
      return [200, { ticketId: t.id, currentCycleId: history[t.id][0].id, subtasksAccess: 'ALL', ...page, cycles: page.cycles.map(c => ({ ...c, ownership: c.isEnded ? c.ownership : { ...owners(t), basis: 'CURRENT', capturedAt: null }, subtasks: taskPage.items.filter(s => s.createdInCycleId === c.id).map(taskView), subtasksHasMore: taskPage.hasMore, subtasksNextCursor: taskPage.nextCursor })) }]
    }
    if (request.method === 'GET')
      return [
        200,
        { ...t, requester: requesterOf(t), ownership: { ...ownership(t), helpingTeams: helpingTeams(t) }, mergedInto: mergedInto(t), mergedTickets: mergedTickets(t), currentNotice: noticeOf(t), currentCycle: history[t.id][0], staffAccess: viewing ? 'VIEWING' : 'WORKING' },
      ]
    mutations.push({ path, body })
    if (conflict) {
      conflict = false
      return [409, { message: 'Stale write' }]
    }
    if (forbidden) {
      forbidden = false
      return [403, { message: 'You can no longer change this ticket' }]
    }
    if (match[2] === 'take') {
      if (t.assignedAgentId !== null) return [409, { message: `${person(t.assignedAgentId).displayName} already has this ticket` }]
      const teamId = body.teamId ?? (inMyTeams(t.assignedTeamId) ? t.assignedTeamId : myTeams().length === 1 ? myTeams()[0].id : null)
      if (teamId === null) return [400, { message: 'Choose which of your teams gets this ticket' }]
      assert(inMyTeams(teamId))
      if (t.assignedTeamId !== null && t.assignedTeamId !== teamId) assert(body.reason?.trim())
      Object.assign(t, { assignedTeamId: teamId, assignedAgentId: user.id, status: 'ASSIGNED' })
    } else if (match[2] === 'assignment') {
      assert(p.assign)
      assert.equal(body.expectedTeamId, t.assignedTeamId)
      assert.equal(body.expectedAgentId, t.assignedAgentId)
      assert(body.agentId === null || isIn(teamOf(body.teamId), body.agentId))
      if (t.assignedTeamId !== null && t.assignedTeamId !== body.teamId) assert(body.reason?.trim(), 'a team change needs a reason')
      else assert(!('reason' in body))
      t.assignedTeamId = body.teamId
      t.assignedAgentId = body.agentId
      if (body.agentId === null) t.status = 'NEW'
      else if (t.status === 'NEW') t.status = 'ASSIGNED'
    } else if (match[2] === 'status') {
      statusBodies.push({ id: t.id, ...body })
      assert(p.statuses.includes(body.status))
      const open = openSubtaskList(t)
      if (body.status === 'RESOLVED' && open.length && !body.openSubtasksConfirmed) return refuseOpen(open)
      t.status = body.status
      if (['BLOCKED', 'WAITING_FOR_EMPLOYEE'].includes(body.status))
        t.notice = { kind: body.status === 'BLOCKED' ? 'BLOCKED' : 'WAITING', text: body.message ?? null, by: { id: user.id, displayName: user.displayName }, since: now }
      if (terminal(t)) {
        const c = history[t.id][0]
        c.isEnded = true
        c.outcome = t.status
        c.endedAt = now
        c.ownership = { ...owners(t), basis: 'END_OF_WORK', capturedAt: now }
        c.resolutionSummary = body.resolutionSummary ?? null
      }
    } else if (match[2] === 'reopen') {
      assert(p.reopen)
      assert(body.reason.trim())
      assert.deepEqual(Object.keys(body), ['reason'])
      history[t.id][0].isCurrent = false
      t.status = 'IN_PROGRESS'
      history[t.id].unshift({
        ...cycle(t, history[t.id].length + 1),
        startReason: body.reason,
      })
    } else if (match[2] === 'subtasks') {
      assert(p.createSubtask)
      const s = makeTask(
        700 + subtasks.length,
        t.id,
        body.title,
        body.assignedTeamId ?? null,
        body.assignedAgentId ?? null,
      )
      s.description = body.description
      subtasks.push(s)
      return [201, s]
    } else {
      assert(p.edit)
      return ticketChanges.save(t, body, user)
    }
    return [200, t]
  }
  return [404, { message: 'Unknown fixture endpoint' }]
}
function send(method, params = {}) {
  const id = ++serial
  return new Promise((accept, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`CDP timeout: ${method}`))
    }, 10000)
    pending.set(id, { accept, reject, timer })
    socket.send(JSON.stringify({ id, method, params }))
  })
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  })
  if (result.exceptionDetails)
    throw new Error(JSON.stringify(result.exceptionDetails))
  return result.result.value
}
async function until(check, label) {
  for (let n = 0; n < 100; n++) {
    if (await check()) {
      await a11y.scan(evaluate)
      return
    }
    await delay(100)
  }
  throw new Error(`Timed out: ${label}`)
}
const droppedRequests = createDroppedRequests()
const waitText = (text) =>
  until(
    () =>
      evaluate(`document.body?.textContent.includes(${JSON.stringify(text)}) === true`),
    text,
  )
const appRendered = `(document.querySelector('#root')?.childElementCount ?? 0) > 0`
async function navigate(path) {
  const { errorText } = await send('Page.navigate', { url: `http://127.0.0.1:3000${path}` })
  if (errorText) throw new Error(`Could not open ${path}: ${errorText}`)
  await delay(150)
  for (let n = 0; n < 100; n++) {
    if (await evaluate(appRendered)) return
    await delay(100)
  }
  throw new Error(`Timed out: ${path} never rendered`)
}
async function click(text) {
  await until(() => evaluate(`[...document.querySelectorAll('button,a')].some(el => el.textContent.trim() === ${JSON.stringify(text)} && !el.disabled)`), `ready: ${text}`)
  await evaluate(
    `(() => { const el = [...document.querySelectorAll('button,a')].find(el => el.textContent.trim() === ${JSON.stringify(text)}); if (!el || el.disabled) throw Error('Missing or disabled: ' + ${JSON.stringify(text)}); const popover=el.closest('[popover]'); if(popover && !popover.matches(':popover-open')) popover.previousElementSibling.click(); el.click(); })()`,
  )
  await delay(70)
}
const pickers = { '[aria-label="Assignment agent"]': 'Agent' }
async function fill(selector, value) {
  if (pickers[selector]) return pickPerson(pickers[selector], value)
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), `field: ${selector}`)
  await evaluate(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); const prototype = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`,
  )
  await delay(30)
}
async function pickPerson(label, id) {
  const name = person(Number(id)).displayName
  await evaluate(`document.querySelector('dialog [data-picker=${JSON.stringify(label)}] [aria-label^="Remove"]')?.click()`)
  const search = `[aria-label="${label} search"]`
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify(search)})`), `${label} search`)
  await fill(search, name)
  const option = `[...document.querySelectorAll('dialog [role=option]')].find(el => el.textContent.includes(${JSON.stringify(name)}))`
  await until(() => evaluate(`!!${option}`), `${label}: ${name}`)
  await evaluate(`${option}.click()`)
  await until(() => evaluate(`document.querySelector('dialog [data-picker=${JSON.stringify(label)}] [data-slot=picked-person]')?.textContent.includes(${JSON.stringify(name)})`), `${label} picked`)
}
const boardTeams = () => evaluate(`[...document.querySelectorAll('input[name="assignment-team"]')].map(i => Number(i.value))`)
async function waitBoard() {
  await until(() => evaluate(`!!document.querySelector('input[name="assignment-team"]')`), 'assignment board loaded')
}
async function pickTeam(id) {
  await waitBoard()
  await evaluate(`document.querySelector('input[name="assignment-team"][value="${id}"]').click()`)
  await delay(30)
}
async function pickAgent(id) {
  await until(() => evaluate(`!!document.querySelector('input[name="assignment-agent"][value="${id}"]')`), `agent choice ${id}`)
  await evaluate(`document.querySelector('input[name="assignment-agent"][value="${id}"]').click()`)
  await delay(30)
}
async function checkLabel(text) {
  await evaluate(
    `(() => { const label = [...document.querySelectorAll('label')].find(el => el.textContent.trim() === ${JSON.stringify(text)}); if (!label) throw Error('Missing label'); label.querySelector('input').click(); })()`,
  )
}
try {
  await until(async () => {
    if (preview.exitCode !== null) throw Error(previewFailure)
    try {
      return (await fetch('http://127.0.0.1:3000')).ok
    } catch {
      return false
    }
  }, 'preview server')
  const port = await browser.ready()
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  socket = new WebSocket(
    tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl,
  )
  await new Promise((accept) =>
    socket.addEventListener('open', accept, { once: true }),
  )
  socket.addEventListener('message', async (event) => {
    const data = JSON.parse(event.data)
    droppedRequests.observe(data)
    if (data.id) {
      const entry = pending.get(data.id)
      if (!entry) return
      clearTimeout(entry.timer)
      pending.delete(data.id)
      data.error
        ? entry.reject(new Error(JSON.stringify(data.error)))
        : entry.accept(data.result)
      return
    }
    if (
      data.method === 'Runtime.consoleAPICalled' &&
      data.params.type === 'error'
    )
      browserErrors.push(data.params.args)
    if (data.method === 'Runtime.exceptionThrown')
      browserErrors.push(data.params.exceptionDetails)
    if (data.method === 'Fetch.requestPaused') {
      const { requestId, request } = data.params
      try {
        const [status, body, lag, cacheControl] =
          request.method === 'OPTIONS'
            ? [200, {}]
            : (await liveNotifications.respond(request)) ?? (await response(request))
        if (lag) await delay(lag)
        await send('Fetch.fulfillRequest', {
          requestId,
          responseCode: status,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json' },
            ...(cacheControl ? [{ name: 'Cache-Control', value: cacheControl }] : []),
            {
              name: 'Access-Control-Allow-Origin',
              value: 'http://127.0.0.1:3000',
            },
            { name: 'Access-Control-Allow-Credentials', value: 'true' },
            {
              name: 'Access-Control-Allow-Headers',
              value: 'content-type,authorization,x-requested-with',
            },
            {
              name: 'Access-Control-Allow-Methods',
              value: 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
            },
          ],
          body: Buffer.from(JSON.stringify(body)).toString('base64'),
        })
      } catch (error) {
        if (await droppedRequests.wasDropped(data.params, error)) return
        browserErrors.push(`${request.method} ${request.url}: ${error}`)
        await send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {})
      }
    }
  })
  await send('Network.enable')
  await send('Page.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.attachmentConfirmations = []; new MutationObserver(() => { const button = document.querySelector("dialog[open] button[data-confirm]"); if (!button || button.dataset.seen) return; button.dataset.seen = "1"; window.attachmentConfirmations.push(button.closest("dialog").querySelector("h2").textContent); button.click() }).observe(document, { childList: true, subtree: true })' })
  await send('Runtime.enable')
  await send('Fetch.enable', {
    patterns: [{ urlPattern: 'http://localhost:8000/*' }],
  })
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1050,
    deviceScaleFactor: 1,
    mobile: false,
  })
  const why = '[aria-label="Why the team changes"]'
  const openAssignment = async () => {
    const change = `document.querySelector('[aria-label="Change team or agent"]:not(:disabled)')`
    await until(() => evaluate(`!!${change}`), 'change team or agent')
    await evaluate(`${change}.click()`)
    await waitBoard()
  }
  const takeRow = async (id) => {
    const row = `document.querySelector('[aria-label="Take it, ticket #${id}"]:not(:disabled)')`
    await until(() => evaluate(`!!${row}`), `take ticket ${id}`)
    await evaluate(`${row}.click()`)
  }
  const absent = async (text) =>
    assert(
      !(await evaluate(
        `document.body.textContent.includes(${JSON.stringify(text)})`,
      )),
      `Unexpected text: ${text}`,
    )
  const button = async (text) =>
    evaluate(
      `[...document.querySelectorAll('button')].some(el => el.textContent.trim() === ${JSON.stringify(text)})`,
    )
  const action = async (text) => {
    await until(() => button(text), text)
    await click(text)
    await until(() => evaluate(`!!document.querySelector('dialog[open] form button[type="submit"]')`), `dialog for ${text}`)
  }
  const submit = async () => {
    await until(() => evaluate(`document.querySelector('dialog[open] form button[type="submit"]')?.disabled === false`), 'dialog can be submitted')
    await evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`)
    await delay(70)
  }
  const blockedDialog = () => evaluate(`document.querySelector('dialog[open] form button[type="submit"]').disabled`)
  if (process.argv.includes('--visual-stabilization')) {
    await operationsVisual({ until, send, evaluate, navigate, waitText, click, fill, tickets, browserErrors, setUser: (role, id) => { user = { ...user, role, id } }, setFailure: value => { failure = value } })
  } else if (process.argv.includes('--analytics')) {
    help.missing.push({ id: 9, question: 'Where is the guest wifi?', people: 2, lastAskedAt: '2026-10-15T09:00:00.000Z', answeredBy: null })
    help.unsourced.push({ ticketId: 143, title: 'Printer has no toner', category: 'Hardware', at: '2026-10-15T09:00:00.000Z', noSource: true })
    await analyticsBrowser({ fixture: analytics, navigate, waitText, evaluate, fill, click, send, setUser: role => { user = { ...user, role } }, browserErrors })
  } else if (process.argv.includes('--list-fallbacks')) {
    const checkRows = async (expected) => {
      await waitText(expected)
      const text = await evaluate("document.querySelector('.ticket-rows').textContent")
      assert(!/(Category|Agent|Manager) #\d+/.test(text), 'No database-ID fallback labels')
    }
    await navigate('/work/all'); await checkRows('Ali')
    await waitText('Network')
    tickets[1].categoryId = 99999
    tickets[1].assignedAgentId = null
    await navigate('/work/all'); await checkRows('Network support')
    await waitText('Category unavailable')
    await navigate('/work/team'); await checkRows('Nobody yet')
    await navigate('/work/unassigned'); await checkRows('VPN without a team')
    user = { ...user, role: 'AGENT', id: 31 }
    const task = subtasks.find(task => task.ticketId === 143)
    task.assignedAgentId = 31
    task.createdInCycleId = history[143][0].id
    await navigate('/work/tickets'); await checkRows('You help on it')
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: true })
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
    await droppedRequestsSettled()
    assert.deepEqual(browserErrors, [])
    console.log('PASS: known/unavailable categories, agent, team, unassigned and helper labels; no raw-ID fallbacks; mobile layout')
  } else if (process.argv.includes('--ui-polish')) {
    await operationsPolish({ send, evaluate, navigate, waitText, click, fill, requests, browserErrors })
  } else {
  const originalUser = user
  const originalLength = tickets.length
  for (const [route, role, id, team, agent] of [
    ['/work/unassigned', 'MANAGER', 20, null, null],
    ['/work/unassigned', 'AGENT', 31, null, null],
    ['/work/tickets', 'MANAGER', 20, 8, 20],
    ['/work/tickets', 'AGENT', 31, 8, 31],
    ['/work/team', 'MANAGER', 20, 8, 31],
    ['/work/team', 'AGENT', 32, 8, 31],
  ]) {
    user = { ...originalUser, role, id }
    for (let i = 0; i < 61; i++) tickets.push(makeTicket(1000 + i, `scale queue ${i}`, team, agent))
    await navigate(`${route}?search=scale`)
    await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 20"), 'bounded queue')
    await waitText('1–20 of 61')
    const firstPage = await evaluate("[...document.querySelectorAll('.ticket-row')].map(row => row.href).join()")
    await evaluate(`document.querySelector('[aria-label="Next page"]').click()`)
    await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 20").then(async ok => ok && (await evaluate("[...document.querySelectorAll('.ticket-row')].map(row => row.href).join()")) !== firstPage), 'queue page 2')
    await waitText('21–40 of 61')
    await evaluate(`document.querySelector('[aria-label="Page 4"]').click()`)
    await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 1"), 'queue final page')
    await waitText('61–61 of 61')
    await fill('[aria-label="Search work tickets"]', 'scale queue 60')
    await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 1 && !new URLSearchParams(location.search).has('page')"), 'queue search resets to page 1')
    await navigate(`${route}?search=scale+queue+60`)
    await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 1"), 'queue deep reload')
    tickets.splice(originalLength)
    console.log(`PASS: ${role} ${route} server pages, search reset and deep reload`)
  }
  user = originalUser
  for (const route of ['/dashboard', '/work/team', '/work/all']) {
    await navigate(route)
    await until(() => evaluate(`(() => { const row = [...document.querySelectorAll('.ticket-row')].find(row => row.textContent.includes('Owned network issue')); return !!row && (row.closest('.ticket-row-shell') ?? row).textContent.includes('Ali') })()`), `${route} names the assigned agent`)
    assert(!await evaluate(`/An agent|Agent assigned|Manager owned/.test(document.querySelector('main').textContent)`), `${route} has no nameless labels`)
  }
  const beforeDetail = requests.length
  await navigate('/work/tickets/143')
  await waitText('#143 · Maya · Opened')
  assert(!requests.slice(beforeDetail).some((entry) => entry.includes('/ticket-options/people')), 'the requester comes with the ticket')
  console.log('PASS: home, work lists and All tickets name the assigned people, and the ticket brings its requester')
  await navigate('/work-history')
  await waitText('Completed VPN verification')
  await waitText('Ended the work')
  assert(!await evaluate(`document.querySelector('[aria-label="Your role"]').textContent.includes('manager')`), 'nobody is credited as a manager')
  assert.equal(await evaluate(`document.querySelectorAll('.history-row').length`), 25)
  assert(!await evaluate(`!!document.querySelector('a[href="/work/tickets/800"]')`))
  await waitText('Record only')
  await evaluate(`document.querySelector('[aria-label="History pages"] [aria-label="Next page"]').click()`)
  await waitText('26–27 of 27')
  assert.equal(await evaluate(`document.querySelectorAll('.history-row').length`), 2)
  await evaluate(`document.querySelector('[aria-label="History pages"] [aria-label="Previous page"]').click()`)
  await waitText('1–25 of 27')
  await fill('[aria-label="Your role"]', 'COMPLETED_SUBTASK')
  await waitText('Completed VPN verification')
  await until(() => evaluate(`document.querySelectorAll('.history-row').length === 1`), 'filtered history')
  await evaluate(`document.querySelector('[data-slot="date-range-trigger"]').click()`)
  await until(() => evaluate(`!!document.querySelector('[aria-label="From date"]')`), 'date range opens')
  await fill('[aria-label="From date"]', '2027-01-01')
  await waitText('Nothing matches these filters')
  await fill('[aria-label="From date"]', '')
  await until(() => evaluate(`!location.search.includes('from=')`), 'date filter cleared')
  await evaluate(`document.querySelector('[data-slot="date-range-trigger"]').click()`)
  await fill('[aria-label="Your role"]', '')
  await until(() => evaluate(`!!document.querySelector('.history-row a')`), 'all history rows again')
  await evaluate(`document.querySelector('.history-row a').click()`)
  await waitText('Owned network issue')
  assert(await evaluate(`!!document.querySelector('[aria-label="Breadcrumb"] a[href="/work-history"]')`))
  await evaluate(`document.querySelector('[aria-label="Breadcrumb"] a[href="/work-history"]').click()`)
  await waitText('Record only')
  await evaluate(`document.querySelector('.history-row a').click()`)
  await waitText('Owned network issue')
  console.log('PASS: manager history, completed subtask, pagination, filters, empty state and current ticket navigation')
  user = { ...user, id: 31, role: 'AGENT' }
  await navigate('/work-history')
  await waitText('Your role')
  await waitText('Completed VPN verification')
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'History fits mobile viewport')
  const historyMobile = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(tmpdir(), 'eds-work-history-mobile.png'), Buffer.from(historyMobile.data, 'base64'))
  failure = true
  await navigate('/work-history')
  await waitText('Service temporarily unavailable')
  failure = false
  await click('Try again')
  await waitText('Completed VPN verification')
  await navigate('/work/tickets/800')
  await waitText('could not be found')
  console.log('PASS: agent history, inaccessible historical ticket, mobile layout and error retry')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false })
  user = { ...user, id: 20, role: 'MANAGER' }
  await navigate('/dashboard')
  await waitText('Your teams’ work at a glance')
  await waitText('Rating, 30 days')
  await waitText('4.3')
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.home-stats a')].map(a => a.getAttribute('href'))`), ['/work/team?sla=overdue', '/work/team?sla=due_today', '/work/team', '/work/team?status=WAITING_FOR_EMPLOYEE', '/work/unassigned'])
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.desktop-sidebar nav a')].map(a => a.textContent.trim())`), ['My Requests', 'Analytics', 'My work', 'My team', 'Unassigned', 'Subtasks', 'All tickets', 'Work History', 'Reply templates', 'Help center'])
  await waitText('Owned network issue')
  await absent('Former Ali assignment')
  notifications.add(20, 'REQUESTER_MESSAGE', 143)
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await waitText('The requester replied on ticket #143.')
  await click('The requester replied on ticket #143.')
  // The title is already on the dashboard behind the panel, so wait for the
  // address: /tickets/143 forwards staff to /work/tickets/143 once loaded.
  await until(async () => (await evaluate('location.pathname')) === '/work/tickets/143', 'manager lands on the work ticket page')
  await waitText('Owned network issue')
  console.log('PASS: manager notification panel and authorized ticket navigation')
  {
    const savedUser = user
    await helpBrowser({ fixture: help, navigate, waitText, evaluate, click, fill, send, setUser: (role, id) => { user = { ...user, role, id } } })
    user = savedUser
  }
  {
    suggested.item = { id: 61, ticketId: 143, basis: 'GENERAL', summary: 'Restart the router.', points: [{ text: 'Hold the button for ten seconds.', sources: [] }], citations: [], requestedBy: null, createdAt: '2026-12-20T09:00:00.000Z', myFeedback: null }
    await navigate('/work/tickets/143')
    const group = `document.querySelector('[role=group][aria-label="Rate this suggestion"]')`
    await until(() => evaluate(`!!${group}`), 'votes under the suggestion')
    await evaluate(`${group}.querySelector('[aria-label="Not helpful"]').click()`)
    await click('Out of date')
    await until(() => suggested.item.myFeedback?.reason === 'OUT_OF_DATE', 'the vote and reason are saved')
    await navigate('/work/tickets/143')
    await until(() => evaluate(`${group}?.querySelector('[aria-label="Not helpful"]').getAttribute('aria-pressed') === 'true'`), 'the vote is remembered')
    await evaluate(`${group}.querySelector('[aria-label="Not helpful"]').click()`)
    await until(() => suggested.item.myFeedback === null, 'the vote is taken back')
    suggested.item = null
    console.log('PASS: a suggested solution takes one vote with a reason, which can be taken back')
  }
  {
    watcherPeople.allowed = [73, 74]
    await navigate('/work/tickets/143')
    await until(() => evaluate(`!!document.querySelector('[aria-label="Add line manager: Lina Manager"]')`), 'line manager offered')
    await click('Add follower')
    await waitText('Only the requester can add other colleagues. They are told who you add.')
    await fill('[aria-label="Find a person to add as a follower"]', 'hana')
    await waitText('No matching people you can add.')
    await fill('[aria-label="Find a person to add as a follower"]', 'omar')
    await until(() => evaluate(`document.querySelector('.watcher-add [role=option]')?.textContent.includes('Omar Agent')`), 'agent candidate')
    const refusal = "You can add the requester's line managers, agents and managers. Only the requester can add other colleagues."
    watcherPeople.refusal = { status: 403, message: refusal }
    watcherPeople.allowed = [73]
    await evaluate(`document.querySelector('.watcher-add [role=option]').click()`)
    await waitText(refusal)
    assert(!await evaluate(`document.body.textContent.includes('Could not update the followers.')`))
    watcherPeople.refusal = null
    await evaluate(`document.querySelector('[aria-label="Add line manager: Lina Manager"]').click()`)
    await waitText('Lina Manager now follows this ticket.')
    await until(() => evaluate(`!document.querySelector('[aria-label^="Add line manager"]')`), 'line manager button gone')
    assert.deepEqual(watcherPeople.adds, [74, 73])
    tickets[1].watchers = []
    console.log('PASS: handlers see who they may add and why, line manager buttons, and the refusal message when the rule changed')
  }
  await navigate('/work/tickets/143')
  await waitText('Owned network issue')
  assert.equal(await evaluate(`[...document.querySelectorAll('[aria-labelledby="ticket-glance"] dt')].find(el => el.textContent === 'Teams').nextElementSibling.textContent`), 'Network supportManagers: Sara, RanaInfrastructureManager: Omar')
  await absent('Take responsibility')
  await absent('Transfer responsibility')
  await openAssignment()
  await waitBoard()
  assert.deepEqual(await boardTeams(), [8, 9, 10], 'any team can be chosen')
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('input[name="assignment-team"], input[name="assignment-agent"]')].filter(i => i.checked).map(i => i.value)`), ['8', '31'])
  assert(await blockedDialog(), 'nothing changed yet')
  await waitText('Choose another team or agent.')
  assert.equal(await evaluate(`Math.round(document.querySelector('dialog[open]').getBoundingClientRect().width)`), 720)
  await pickTeam(10)
  await waitText('Ali is no longer the agent, and the new team is told.')
  assert(await evaluate(`document.querySelector('.assignment-board').compareDocumentPosition(document.querySelector('.assignment-move')) & Node.DOCUMENT_POSITION_FOLLOWING`), 'the reason comes after the choice')
  await until(() => evaluate(`(() => { const box = document.querySelector('${why}').getBoundingClientRect(), footer = document.querySelector('dialog[open] .form-footer').getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight && (box.bottom <= footer.top || box.top >= footer.bottom) })()`), 'the reason is scrolled into view')
  assert(await blockedDialog(), 'changing the team needs a reason')
  await fill(why, '   ')
  assert(await blockedDialog(), 'spaces are no reason')
  await fill(why, 'They look after the office')
  assert(!(await blockedDialog()))
  await pickTeam(8)
  assert(!await evaluate(`!!document.querySelector('${why}')`), 'the same team needs no reason')
  await click('Cancel')
  console.log('PASS: any team can be chosen, and only another team asks why')
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await navigate('/work/tickets/146')
  await waitText('Printer offline')
  await until(() => evaluate(`!!document.querySelector('button[aria-label="More ticket actions"]')?.offsetParent`), 'actions menu on a phone')
  await evaluate(`document.querySelector('button[aria-label="More ticket actions"]').click()`)
  await until(() => evaluate(`!!document.querySelector('.action-menu:popover-open')`), 'menu open on a phone')
  assert(await evaluate(`(() => {
    const menu = document.querySelector('.action-menu:popover-open')
    const rows = [...menu.querySelectorAll('button')].map((row) => row.getBoundingClientRect())
    return menu.textContent.startsWith('#146') && rows.length === 2 && rows.every((row) => row.height >= 44 && row.width > 340) && rows.at(-1).bottom > innerHeight - 40
  })()`), 'the menu is a headed panel at the bottom with 44px rows')
  await navigate('/work/tickets/146')
  await waitText('Printer offline')
  await evaluate(`[...document.querySelectorAll('[role=tab],button')].find((tab) => tab.textContent.trim() === 'Details').click()`)
  await until(() => evaluate(`!!document.querySelector('button[aria-label="Change team or agent"]')?.offsetParent`), 'team and agent on a phone')
  assert(await evaluate(`[...document.querySelectorAll('.primary-ticket-actions > button, [aria-labelledby="ticket-glance"] button')].filter(b => b.offsetParent).every(b => b.getBoundingClientRect().height >= 44)`), 'phone buttons are 44px high')
  await waitText('Nobody yet')
  assert.equal(await evaluate(`[...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Take it').length`), 1, 'Take it is offered once')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false })
  await navigate('/work/tickets/143')
  await waitText('Owned network issue')
  boardCap = 1
  await openAssignment()
  await waitText('most relevant teams')
  assert(await evaluate(`(() => {
    const submit = document.querySelector('dialog[open] .form-footer button[type=submit]')
    const before = submit.textContent
    submit.textContent = 'Assign to EMEA Service Desk and Field Support Team'
    submit.style.width = '171px'
    const fits = submit.scrollWidth <= submit.clientWidth && submit.scrollHeight <= submit.clientHeight
    submit.style.width = ''
    submit.textContent = before
    return fits
  })()`), 'a long name wraps inside the dialog button')
  assert.deepEqual(await boardTeams(), [8])
  await fill('[aria-label="Search teams by name"]', 'infra')
  await until(async () => JSON.stringify(await boardTeams()) === '[9]', 'team found by name')
  assert(await evaluate(`!!document.querySelector('[aria-label="Search teams by name"]')`))
  await click('Cancel')
  boardCap = Infinity
  console.log('PASS: a cut team list says so and finds the rest by name')
  await navigate('/work/team')
  await waitText('Owned network issue')
  await waitText('Printer offline')
  await absent('Former Ali assignment')
  await absent('VPN without a team')
  await until(() => evaluate(`[...document.querySelectorAll('.ticket-row-shell')].find(row => row.textContent.includes('Owned network issue')).textContent.includes('Network support + Infrastructure')`), 'the list shows the helping team')
  await evaluate(`document.querySelector('[role=switch][aria-label="No agent yet"]').click()`)
  await until(() => lastTicketList.get('noAgent') === 'true', 'no agent yet reaches the list')
  await until(() => evaluate(`document.querySelectorAll('.ticket-row').length === 1`), 'only tickets without an agent')
  await fill('[aria-label="Filter by team"]', '10')
  await until(() => lastTicketList.get('teamId') === '10', 'team filter reaches the list')
  await waitText('No matching tickets')
  await click('Save view')
  await fill('[aria-label="View name"]', 'Field, free')
  await click('Save')
  await waitText('Field, free')
  assert.deepEqual(savedViews.pop().filters, { noAgent: true, teamId: 10 }, 'a view remembers the team')
  await click('Clear filters')
  await until(() => evaluate(`document.querySelectorAll('.ticket-row').length === 3`), 'all team tickets again')
  const printer = tickets.find((t) => t.id === 146)
  printer.assignedAgentId = 32
  printer.status = 'ASSIGNED'
  await takeRow(146)
  await waitText('Layla already has this ticket')
  await until(() => evaluate(`!document.querySelector('[aria-label="Take it, ticket #146"]') && document.querySelector('.ticket-rows').textContent.includes('Layla')`), 'the list shows who was faster')
  printer.assignedAgentId = null
  printer.status = 'NEW'
  await navigate('/work/team')
  await takeRow(146)
  await waitText('You have ticket #146 now')
  assert.deepEqual(mutations.at(-1), { path: '/tickets/146/take', body: {} }, 'a ticket of my team is taken without questions')
  await until(() => evaluate(`!document.querySelector('[aria-label="Take it, ticket #146"]') && [...document.querySelectorAll('.ticket-row-shell')].find(row => row.textContent.includes('Printer offline')).textContent.includes('You')`), 'the row shows the new agent')
  await navigate('/work/tickets')
  await waitText('Printer offline')
  printer.assignedAgentId = null
  printer.status = 'NEW'
  mutations.length = 0
  console.log('PASS: My team filters, taking a ticket, and being told who was faster')
  await navigate('/work/intake')
  await until(() => evaluate(`location.pathname === '/work/unassigned'`), 'the old address leads to Unassigned')
  await waitText('VPN without a team')
  await absent('Owned network issue')
  assert(
    await evaluate(`!!document.querySelector('a[href="/work/tickets/142"]')`),
  )
  await evaluate(`document.querySelector('a[href="/work/tickets/142"]').click()`)
  await until(() => button('Take it'), 'take it on the ticket')
  assert(await evaluate(`!!document.querySelector('[aria-label="Breadcrumb"] a[href="/work/unassigned"]')`))
  await evaluate(`document.querySelector('[aria-label="Breadcrumb"] a[href="/work/unassigned"]').click()`)
  await waitText('New tickets without a team.')
  await until(() => evaluate(`!!document.querySelector('a[href="/work/tickets/142"]')`), 'unassigned row after breadcrumb navigation')
  await navigate('/work/tickets/142')
  await until(() => evaluate(`!!document.querySelector('[aria-label="Breadcrumb"] a[href="/work/unassigned"]')`), 'a ticket without a team belongs to Unassigned from its own address too')
  await until(() => button('Send reply'), 'support can write before anyone has the ticket')
  assert(await button('Edit details'))
  assert(await button('Create subtask'))
  assert(await button('Assign'))
  assert(!(await button('Change status')), 'a new ticket is taken first')
  await action('Take it')
  await waitText('Which of your teams gets it?')
  assert(await blockedDialog(), 'a person in several teams chooses one')
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
  })
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
  })
  await until(
    () => evaluate('!document.querySelector("dialog")'),
    'Escape dismisses the question',
  )
  assert.equal(mutations.length, 0)
  await action('Take it')
  assert.deepEqual(await evaluate(`[...document.querySelector('[aria-label="Team that gets the ticket"]').options].map(o => o.textContent)`), ['Choose a team', 'Network support', 'Field support'])
  await fill('[aria-label="Team that gets the ticket"]', '8')
  await submit()
  await waitText('You have ticket #142 now')
  assert.deepEqual(mutations.at(-1), { path: '/tickets/142/take', body: { teamId: 8 } })
  await waitText('Back to My work')
  await openAssignment()
  await waitBoard()
  await pickAgent(31)
  await submit()
  await waitText('Assignment changed')
  await waitText('Assigned')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'IN_PROGRESS')
  await submit()
  await waitText('In progress')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'WAITING_FOR_EMPLOYEE')
  await waitText('What do you need from the employee?')
  assert(await blockedDialog(), 'a question is required')
  await fill('[aria-label="Message to the employee"]', 'Which VPN profile do you use?')
  await submit()
  await waitText('Waiting for employee')
  assert.equal(statusBodies.at(-1).message, 'Which VPN profile do you use?')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'IN_PROGRESS')
  await submit()
  await until(() => evaluate(`!document.querySelector('dialog')`), 'work resumed')
  console.log('PASS: waiting for the employee needs a question')
  await click('Edit details')
  await fill('#ticket-title', 'VPN now owned')
  await click('Save changes')
  await waitText('VPN now owned')
  await until(() => button('Edit details'), 'edit saved')
  const shared = tickets.find(t => t.id === 142)
  const colleague = { id: 31, displayName: 'Ali' }
  const oldDescription = shared.description
  await click('Edit details')
  await fill('#ticket-title', 'VPN: manager title')
  ticketChanges.change(shared, 'description', 'Ali: it also fails on Wi-Fi', colleague)
  await click('Save changes')
  await until(() => button('Edit details'), 'both edits saved')
  await waitText('VPN: manager title')
  await waitText('Ali: it also fails on Wi-Fi')
  assert.deepEqual(mutations.at(-1).body, { title: 'VPN: manager title', base: { title: 'VPN now owned' } })
  await click('Edit details')
  await fill('#ticket-title', 'Manager again')
  await fill('#ticket-description', 'Manager description')
  ticketChanges.change(shared, 'title', 'Ali title', colleague)
  ticketChanges.change(shared, 'tagIds', [], colleague)
  await click('Save changes')
  await waitText('Ali changed this while you were editing')
  assert.equal(await evaluate(`document.querySelectorAll('.field-edit-conflict').length`), 1, 'only the shared field asks')
  const blocked = mutations.length
  await click('Save changes')
  await waitText('Choose which version to keep first.')
  assert.equal(mutations.length, blocked)
  await click('Use the saved version')
  assert.equal(await evaluate(`document.querySelector('#ticket-title').value`), 'Ali title')
  await click('Put my version back')
  assert.equal(await evaluate(`document.querySelector('#ticket-title').value`), 'Manager again')
  await click('Save changes')
  await until(() => button('Edit details'), 'chosen version saved')
  await waitText('Manager description')
  assert.equal(shared.title, 'Manager again')
  await waitText('Edit history')
  await click('Edit details')
  await fill('#ticket-title', 'VPN now owned')
  await fill('#ticket-description', oldDescription)
  await click('Save changes')
  await until(() => button('Edit details'), 'title restored')
  console.log('PASS: different fields both save, the same field asks which version to keep, and edit history lists both')
  await openAssignment()
  await pickTeam(9)
  assert(await evaluate(`document.querySelector('input[name="assignment-agent"][value=""]').checked`))
  await fill(why, 'Needs a new server')
  await submit()
  await waitText('Infrastructure')
  await waitText('Nobody yet')
  assert.deepEqual(mutations.at(-1).body, { teamId: 9, agentId: null, expectedTeamId: 8, expectedAgentId: 31, reason: 'Needs a new server' })
  assert(!(await button('Decline')), 'only a manager of the team can decline')
  assert(!(await evaluate(`!!document.querySelector('#ticket-priority-control')`)), 'only a manager of the team sets the priority')
  await action('Take it')
  await waitText('It moves from Infrastructure to your team.')
  await fill('[aria-label="Team that gets the ticket"]', '8')
  assert(await blockedDialog(), 'taking it from another team needs a reason')
  await fill(why, 'It is our VPN after all')
  await submit()
  await waitText('Network support')
  assert.deepEqual(mutations.at(-1).body, { teamId: 8, reason: 'It is our VPN after all' })
  await until(() => evaluate(`!!document.querySelector('#ticket-priority-control')`), 'a manager of the team sets the priority')
  assert(await button('Decline'))
  await openAssignment()
  await pickAgent(31)
  await submit()
  await until(() => evaluate(`document.querySelector('[aria-labelledby="ticket-glance"]').textContent.includes('Ali')`), 'the new agent is shown')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'IN_PROGRESS')
  await submit()
  await waitText('In progress')
  console.log('PASS: Unassigned, taking for one of my teams, moving with a reason, cleared agent, status and metadata')
  await until(() => evaluate(`(() => { const tab = [...document.querySelectorAll('[aria-label="Conversation or internal notes"] button')].find(el => el.textContent.startsWith('Internal notes')); tab?.click(); return !!tab })()`), 'internal notes tab')
  await fill('[aria-label="Message content"]', 'Manager public update')
  await selectAttachment('[aria-label="Conversation"] input[type=file]', 'support.txt')
  await fill('[aria-label="Internal note content"]', 'Private draft survives public posting')
  await click('Send reply')
  await waitText('Manager public update')
  {
    const article = help.articles.find((item) => item.status === 'PUBLISHED')
    assert(article, 'help flow published an article earlier')
    await evaluate(`[...document.querySelectorAll('[aria-label="Conversation"] button')].find(b => b.getAttribute('aria-label') === 'Attach help article').click()`)
    await fill('[aria-label="Search help articles"]', 'vpn')
    await click('Connect to the VPN from home')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Message content"]').value`), `Help article: Connect to the VPN from home /help/${article.id}`)
    await click('Send reply')
    await until(() => evaluate(`!!document.querySelector('[aria-label="Conversation"] a[href="/help/${article.id}"]')`), 'article link in message')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Conversation"] a[href="/help/${article.id}"]').textContent`), 'Open article')
    await until(() => evaluate(`!!document.querySelector('a[href="/help/from-ticket/142"]')`), 'create draft article link on an open ticket')
    console.log('PASS: agents attach a published help article to a reply (sent as a link) and can draft an article from an open ticket')
  }
  await until(() => evaluate(`!!document.querySelector('[aria-label="Internal note content"]')`), 'notes loaded')
  assert.equal(await evaluate(`document.querySelector('[aria-label="Internal note content"]').value`), 'Private draft survives public posting')
  communication.records.push(...Array.from({ length: 61 }, (_, i) => ({ id: 11000 + i, ticketId: 142, kind: 'internal-notes', createdInCycleId: history[142][0].id, author: { id: 99, displayName: 'Other support' }, content: `Older private ${i}`, createdAt: '2020-01-01T00:00:00.000Z', editedAt: null, deletedAt: null, attachments: [] })))
  await revalidatePage(evaluate)
  await waitText('Load older notes')
  await click('Load older notes')
  await waitText('Older private 20')
  assert.equal(await evaluate(`document.querySelector('[aria-label="Internal note content"]').value`), 'Private draft survives public posting')
  await click('Load older notes')
  await waitText('Older private 0')
  assert.equal(await evaluate(`document.querySelectorAll('[aria-label="Internal notes \u2014 support only"] .communication-records > li').length`), 61)
  console.log('PASS: long private stream, stable older pages and draft preservation')
  await fill('[aria-label="Internal note content"]', 'Private diagnosis')
  await selectAttachment('[aria-label="Internal notes \u2014 support only"] input[type=file]', 'note.txt')
  await click('Add note')
  await waitText('Private diagnosis')
  assert.equal(await evaluate(`document.querySelectorAll('[aria-label="Internal notes \u2014 support only"] .communication-records > li').length`), 62)
  await until(() => evaluate(`/^Internal notes\\d+$/.test([...document.querySelectorAll('[aria-label="Conversation or internal notes"] button')].at(-1).textContent)`), 'the notes tab shows its real count')
  await click('Edit note')
  await fill('[aria-label="Internal note content"]', 'Private corrected diagnosis')
  await click('Save edit')
  await waitText('Private corrected diagnosis')
  await waitText('edited')
  await evaluate(`document.querySelector('[aria-label="Internal note content"]').closest('section').querySelector('.attachment-card button[aria-label^="Delete attachment"]').click()`)
  await waitText('Attachment deleted')
  await click('Delete note')
  await waitText('Note deleted')
  assert(!await evaluate(`document.body.textContent.includes('Private corrected diagnosis')`))
  console.log('PASS: manager message/note uploads, editing, confirmed attachment and note deletion/tombstones')
  await action('Create subtask')
  assert.deepEqual(await evaluate(`[...document.querySelector('[aria-label="Assignment team"]').options].filter(o => o.value).map(o => Number(o.value))`), [8, 9, 10])
  await fill('[aria-label="Subtask title"]', 'Manager-created work')
  await fill('[aria-label="Subtask description"]', 'Review logs')
  await fill('[aria-label="Assignment team"]', '9')
  await fill('[aria-label="Assignment agent"]', '33')
  await submit()
  await waitText('Manager-created work')
  const created = subtasks.find((s) => s.title === 'Manager-created work')
  await navigate(`/work/subtasks/${created.id}`)
  await waitText('Manager-created work')
  await action('Update subtask')
  await fill('[aria-label="Subtask status"]', 'COMPLETED')
  await submit()
  await until(() => evaluate(`document.querySelector('[data-slot=page-header] .subtask-status')?.textContent === 'Completed'`), 'completed subtask status')
  await click('Update subtask')
  await waitText('This subtask is completed')
  assert(await evaluate(`document.querySelector('[aria-label="Subtask title"]').readOnly`))
  await fill('[aria-label="Subtask status"]', 'IN_PROGRESS')
  assert(await blockedDialog(), 'a reason is required')
  await fill('[aria-label="Reason for reopening the subtask"]', 'It failed again')
  await submit()
  await until(() => evaluate(`document.querySelector('[data-slot=page-header] .subtask-status')?.textContent === 'In progress'`), 'reopened subtask')
  assert.equal(mutations.at(-1).body.reopenReason, 'It failed again')
  await click('Update subtask')
  await fill('[aria-label="Subtask status"]', 'COMPLETED')
  await submit()
  await until(() => evaluate(`document.querySelector('[data-slot=page-header] .subtask-status')?.textContent === 'Completed'`), 'completed again')
  assert.equal(created.completedById, 20)
  await navigate('/work/tickets/143')
  await waitText('Original investigation task')
  await waitText('Frozen history')
  await waitText('Delegated firewall check')
  await navigate('/work/subtasks/603')
  await waitText('Historical work. This subtask is read-only.')
  assert(!(await button('Update subtask')))
  await navigate('/work/tickets/142')
  await waitText('VPN now owned')
  await waitText('Major incident')
  await waitText('Affected printer')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'RESOLVED')
  await until(() => evaluate(`document.querySelector('[aria-label="Also resolve affected tickets"]')?.getAttribute('aria-checked') === 'true'`), 'resolve affected tickets ticked by default')
  assert(await blockedDialog())
  await fill('[aria-label="Resolution summary"]', ' \t ')
  assert(await blockedDialog())
  await fill('[aria-label="Resolution summary"]', 'Updated network client')
  assert(!(await blockedDialog()))
  await submit()
  await waitText('This ticket is read-only.')
  assert.equal(statusBodies.at(-1).resolveLinked, true, 'incident resolution asks to resolve affected tickets')
  console.log('PASS: major incident banner, affected tickets resolved with the incident by default')
  assert(!(await button('Edit details')))
  assert(!(await evaluate(`!!document.querySelector('[aria-label="Change team or agent"]')`)))
  assert(!(await button('Create subtask')))
  assert(await button('Close ticket'))
  await action('Reopen ticket')
  await fill('[aria-label="Reopening reason"]', 'Issue returned')
  await submit()
  await waitText('Reopening #1')
  assert.equal(history[142].length, 2)
  console.log(
    'PASS: manager subtask creation/completion, full history, frozen old work, terminal restrictions and reopen',
  )
  conflict = true
  await openAssignment()
  await pickAgent(32)
  await submit()
  await waitText('Stale write')
  await waitText('Reload ticket')
  const writes = mutations.length
  await delay(150)
  assert.equal(mutations.length, writes)
  await click('Reload ticket')
  await waitText('VPN now owned')
  forbidden = true
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'BLOCKED')
  await fill('[aria-label="Message to the employee"]', 'The part arrives on Monday')
  await submit()
  await waitText('You can no longer change this ticket')
  await click('Cancel')
  console.log('PASS: explicit 409 reload without write retry, and the server’s text when it refuses')
  await navigate('/work/tickets/143')
  await waitText('Owned network issue')
  assert(!(await evaluate(`document.querySelector('.ticket-events').open`)), 'the history is closed at first')
  assert(!requests.includes('GET /tickets/143/events'), 'a closed history is not loaded')
  await evaluate(`document.querySelector('.ticket-events summary').click()`)
  await waitText('Omar moved it from Infrastructure to Network support')
  await waitText('This is about the office network, not the servers.')
  await waitText('Maya sent the request, and the app gave it to Infrastructure')
  await waitText('Ali took it')
  await waitText('Sara changed the priority from Low to Medium')
  await waitText('Ali created the subtask “Delegated firewall check” for Infrastructure and gave it to Mohammad')
  await navigate('/work/tickets/145')
  await until(() => evaluate(`!!document.querySelector('.ticket-events')`), 'history of 145')
  await evaluate(`document.querySelector('.ticket-events summary').click()`)
  await until(() => evaluate(`document.querySelectorAll('.ticket-events li').length === 25`), 'first page of the history')
  await click('Load more')
  await until(() => evaluate(`document.querySelectorAll('.ticket-events li').length === 30`), 'the rest of the history')
  console.log('PASS: ticket history opens on demand, reads in plain words and loads more')
  await navigate('/work/tickets/143')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'BLOCKED')
  await fill('[aria-label="Message to the employee"]', 'The new switch arrives on Monday.')
  await submit()
  await until(() => evaluate(`(() => { const box = document.querySelector('.current-notice'); return !!box && box.textContent.includes('This ticket is blocked.') && box.textContent.includes('The new switch arrives on Monday.') && box.textContent.includes('Sara, since') })()`), 'the blocked box names reason, person and time')
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await until(() => evaluate(`(() => { const box = document.querySelector('.current-notice'), tabs = document.querySelector('[aria-label="Show"]'); return !!tabs && box.getBoundingClientRect().bottom <= tabs.getBoundingClientRect().top })()`), 'the box is above the phone tabs')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false })
  tickets.find((t) => t.id === 143).notice.text = null
  await revalidatePage(evaluate)
  await until(() => evaluate(`!!document.querySelector('.current-notice') && !document.querySelector('.current-notice-text')`), 'without a text only the state is shown')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'IN_PROGRESS')
  await submit()
  await until(() => evaluate(`!document.querySelector('.current-notice') && !document.querySelector('dialog')`), 'the box goes away when the work continues')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'RESOLVED')
  await fill('[aria-label="Resolution summary"]', 'Replaced the switch')
  await submit()
  await waitText('Resolve anyway?')
  await until(() => evaluate(`(() => { const text = document.querySelector('.open-subtasks')?.textContent ?? ''; return text.includes('Current diagnostics') && text.includes('Network support · Ali') && text.includes('Infrastructure · Mohammad') })()`), 'open subtasks with team and agent')
  await click('Go back')
  await until(() => evaluate(`document.querySelector('[aria-label="Resolution summary"]')?.value === 'Replaced the switch'`), 'going back keeps the text')
  assert.equal(tickets.find((t) => t.id === 143).status, 'IN_PROGRESS')
  subtasks.find((s) => s.id === 601).status = 'COMPLETED'
  await submit()
  await waitText('Infrastructure isn’t finished yet:')
  subtasks.find((s) => s.id === 601).status = 'TODO'
  const beforeResolve = structuredClone({ ticket: tickets.find((t) => t.id === 143), cycle: history[143][0] })
  await click('Resolve anyway')
  await waitText('This ticket is read-only.')
  assert.equal(mutations.at(-1).body.openSubtasksConfirmed, true)
  assert.equal(mutations.at(-1).body.resolutionSummary, 'Replaced the switch')
  Object.assign(tickets.find((t) => t.id === 143), beforeResolve.ticket)
  Object.assign(history[143][0], beforeResolve.cycle)
  console.log('PASS: blocked box, and resolving with open subtasks asks first')
  const sara = { ...makeTicket(155, 'Printer on floor 2', 8, 31), requesterId: 12, requester: { id: 12, displayName: 'Hana' } }
  tickets.push(sara)
  history[155] = [cycle(sara)]
  subtasks.push(makeTask(655, 155, 'Look at the printer'))
  await navigate('/work/tickets/155')
  await waitText('Printer on floor 2')
  await until(() => evaluate(`!!document.querySelector('.ticket-links summary')`), 'linked tickets')
  await evaluate(`document.querySelector('.ticket-links summary').click()`)
  await action('Merge')
  await waitText('The employee keeps this ticket')
  await fill('[aria-label="Ticket to merge into"]', '143')
  await submit()
  await waitText('Merge anyway?')
  await click('Merge anyway')
  await waitText('Work on that ticket.')
  assert.deepEqual(mutations.at(-1), { path: '/tickets/155/merge', method: 'POST', body: { intoTicketId: 143, openSubtasksConfirmed: true } })
  assert(!(await button('Change status')), 'a merged ticket is worked on elsewhere')
  assert(!(await button('Take it')))
  communication.records.push({ id: 15500, ticketId: 155, kind: 'messages', createdInCycleId: history[155][0].id, author: { id: 12, displayName: 'Hana' }, content: 'It also beeps', createdAt: '2026-12-23T08:00:00.000Z', editedAt: null, deletedAt: null, attachments: [] })
  await evaluate(`document.querySelector('.merged-notice a').click()`)
  await until(async () => (await evaluate('location.pathname')) === '/work/tickets/143', 'the main ticket opens')
  await until(() => evaluate(`document.querySelector('.merged-tickets')?.textContent.includes('#155 Printer on floor 2')`), 'the main ticket lists the merged one')
  await waitText('It also beeps')
  await until(() => evaluate(`document.querySelector('.message-route')?.textContent === 'From Hana, #155'`), 'the message says where it comes from')
  assert.deepEqual(await evaluate(`[...document.querySelector('[aria-label="Reply to"]').options].map(o => o.textContent)`), ['Maya, #143', 'Hana, #155', 'Everyone'])
  assert.equal(await evaluate(`document.querySelector('[aria-label="Reply to"]').value`), 'REQUESTER')
  await fill('[aria-label="Reply to"]', '155')
  await waitText('Hana sees this on #155.')
  await fill('[aria-label="Message content"]', 'We are looking at the beeping')
  await click('Send reply')
  await until(() => evaluate(`[...document.querySelectorAll('.message-route')].some(el => el.textContent === 'To Hana, #155')`), 'the reply names its reader')
  assert.equal(communication.records.at(-1).ticketId, 155)
  await until(() => evaluate(`document.querySelector('[aria-label="Reply to"]').value === 'REQUESTER'`), 'the next reply goes to the requester again')
  await fill('[aria-label="Reply to"]', 'ALL')
  await waitText('Everyone gets exactly this text. Leave out names and personal details.')
  await fill('[aria-label="Message content"]', 'A new part is on its way')
  await click('Send reply')
  await until(() => evaluate(`[...document.querySelectorAll('.message-route')].some(el => el.textContent === 'To Maya, Hana')`), 'a reply to everyone')
  await fill('[aria-label="Reply to"]', '155')
  await selectAttachment('[aria-label="Conversation"] input[type=file]', 'photo.txt')
  await fill('[aria-label="Message content"]', 'See the photo')
  await waitText('Files can only go to Maya.')
  assert(await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Send reply').disabled`))
  await click('Discard')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'RESOLVED')
  await waitText('#155 is merged into this ticket and is resolved with the same text. Everyone gets exactly this text.')
  await click('Cancel')
  await navigate('/work/all')
  await waitText('Merged into #143')
  await navigate('/work/tickets/155')
  await action('Not a duplicate')
  await submit()
  await until(() => evaluate(`!document.querySelector('.merged-notice') && [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Change status')`), 'a normal ticket again')
  tickets.splice(tickets.indexOf(sara), 1)
  subtasks.splice(subtasks.findIndex((s) => s.id === 655), 1)
  communication.records.splice(0, communication.records.length, ...communication.records.filter((record) => record.ticketId !== 155 && !record.sentTo))
  console.log('PASS: merging, replies to one or everyone, files only to the own requester, resolving together and separating again')
  user = { ...user, id: 31, displayName: 'Ali', role: 'AGENT' }
  notifications.add(31, 'SUBTASK_ASSIGNED', 144, 604)
  notifications.add(31, 'PRIMARY_AGENT_ASSIGNED', 145)
  await navigate('/work/tickets')
  await waitText('Tickets you have, and tickets where you have a subtask.')
  await waitText('Owned network issue')
  await waitText('Private infrastructure issue')
  await absent('Former Ali assignment')
  await until(() => evaluate(`document.querySelector('.notification-badge')?.textContent === '2 unread'`), 'agent initial badge')
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await waitText('You were assigned a subtask on ticket #144.')
  await click('You were assigned a subtask on ticket #144.')
  await waitText('Private parent delegated work')
  assert.equal(await evaluate('location.pathname'), '/work/subtasks/604')
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await waitText('You were assigned ticket #145.')
  await click('You were assigned ticket #145.')
  await until(async () => (await evaluate('location.pathname')) === '/work/tickets/145', 'the ticket opens')
  await waitText('Former Ali assignment')
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await waitText('You were assigned ticket #145.')
  await evaluate(`document.querySelector('.notification-bell').click()`)
  console.log('PASS: agent unread badge, subtask and ticket notification navigation')
  await navigate('/work/tickets/143')
  await waitText('Owned network issue')
  await waitText('Delegated firewall check')
  assert(await button('Create subtask'))
  assert(await evaluate(`!!document.querySelector('[aria-label="Change team or agent"]')`))
  await absent('Transfer responsibility')
  assert(!(await button('Reopen ticket')))
  assert(!(await button('Decline')))
  assert(!(await evaluate(`!!document.querySelector('#ticket-priority-control')`)))
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'BLOCKED')
  await fill('[aria-label="Message to the employee"]', 'The part arrives on Monday')
  await submit()
  await waitText('Blocked')
  assert.equal(mutations.at(-1).body.message, 'The part arrives on Monday')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'IN_PROGRESS')
  await submit()
  await waitText('In progress')
  const requestStart = requests.length
  await navigate('/work/subtasks/604')
  await waitText('Private parent delegated work')
  await absent('Private infrastructure issue')
  assert(
    !requests.slice(requestStart).some((r) => /GET \/tickets(?:$|\/)/.test(r)),
  )
  await action('Update subtask')
  assert.equal(await evaluate(`document.querySelector('[aria-label="Assignment team"]').value`), '8')
  await fill('[aria-label="Subtask status"]', 'COMPLETED')
  await submit()
  await until(() => evaluate(`document.querySelector('[data-slot=page-header] .subtask-status')?.textContent === 'Completed'`), 'completed subtask status')
  assert.equal(subtasks.find((s) => s.id === 604).completedById, 31)
  await navigate('/work/subtasks/603')
  await waitText('Historical work. This subtask is read-only.')
  assert(!(await button('Update subtask')))
  await navigate('/work/tickets/144')
  await waitText('Private infrastructure issue')
  assert(await button('Change status'), 'any agent can work on a ticket of another team')
  assert(await button('Edit details'))
  assert(!(await button('Decline')))
  await until(() => evaluate(`(() => { const tab = [...document.querySelectorAll('[aria-label="Conversation or internal notes"] button')].find(el => el.textContent.startsWith('Internal notes')); tab?.click(); return !!tab })()`), 'internal notes tab')
  await fill('[aria-label="Message content"]', 'Collaborator public update')
  await click('Send reply')
  await waitText('Collaborator public update')
  await until(() => evaluate(`!!document.querySelector('[aria-label="Internal note content"]')`), 'collaborator notes')
  await fill('[aria-label="Internal note content"]', 'Collaborator internal finding')
  await click('Add note')
  await waitText('Collaborator internal finding')
  assert(!(await button('Reopen ticket')))
  console.log('PASS: an agent of another team works on the ticket without the rights of its managers')
  await navigate('/work/tickets')
  await waitText('Updated')
  assert.equal(lastTicketList.get('sort'), null, 'support queues default to the server most-urgent order')
  await until(() => evaluate(`!!document.querySelector('.stale-badge')`), 'stale badge on quiet active tickets')
  await fill('[aria-label="Sort tickets"]', 'oldest')
  await until(() => lastTicketList.get('sort') === 'oldest', 'sort sent to the list')
  await fill('[aria-label="Filter by response target"]', 'overdue')
  await until(() => lastTicketList.get('sla') === 'overdue', 'filter sent to the list')
  await click('Save view')
  await fill('[aria-label="View name"]', 'Old overdue')
  await click('Save')
  await waitText('Old overdue')
  assert.deepEqual(savedViews.at(-1), { id: savedViews.at(-1).id, page: 'assigned', name: 'Old overdue', filters: { sla: 'overdue', sort: 'oldest' }, updatedAt: savedViews.at(-1).updatedAt })
  assert(!(await button('Save view')), 'a view matching the filters is shown as active instead')
  await navigate('/work/tickets')
  await waitText('Old overdue')
  await until(() => lastTicketList && !lastTicketList.get('sort'), 'plain list')
  await click('Old overdue')
  await until(() => lastTicketList.get('sort') === 'oldest' && lastTicketList.get('sla') === 'overdue', 'saved view applied')
  assert(await evaluate(`location.search.includes('sort=oldest') && location.search.includes('sla=overdue')`))
  console.log('PASS: work queue sorting, stale badge, saving and applying a personal view')
  await until(() => evaluate(`!!document.querySelector('[aria-label="Select all shown tickets"]')`), 'bulk selection')
  await evaluate(`document.querySelector('[aria-label="Select all shown tickets"]').click()`)
  await waitText('selected')
  const shown = await evaluate(`document.querySelectorAll('.ticket-row-shell [role=checkbox][aria-checked=true]').length`)
  assert(shown >= 2, 'several tickets selected')
  const offered = await evaluate(`[...document.querySelectorAll('.bulk-bar button')].map(b => b.textContent.trim())`)
  assert.deepEqual(offered, ['Change status', 'Assign', 'Clear selection'], 'an agent changes status and assigns in bulk')
  await click('Change status')
  await until(() => evaluate(`!!document.querySelector('[aria-label="New status"]')`), 'bulk status form')
  await fill('[aria-label="New status"]', 'BLOCKED')
  await fill('[aria-label="Bulk message to the employees"]', 'The part arrives on Monday')
  await click(`Apply to ${shown}`)
  await waitText('stay selected')
  assert.equal(bulkCalls.at(-1).action, 'status')
  assert.equal(bulkCalls.at(-1).status, 'BLOCKED')
  assert.equal(bulkCalls.at(-1).message, 'The part arrives on Monday')
  assert.equal(bulkCalls.at(-1).tickets.length, shown)
  assert(bulkCalls.at(-1).tickets.every(t => typeof t.expectedStatus === 'string'), 'each ticket sent with the status on screen')
  await waitText('You do not have permission to modify this ticket')
  await until(() => evaluate(`document.querySelectorAll('.ticket-row-shell [role=checkbox][aria-checked=true]').length === ${shown - 1}`), 'only refused tickets stay selected')
  console.log('PASS: bulk status change with per-ticket results; refused tickets stay selected')
  await navigate('/work/team')
  await until(() => evaluate(`!!document.querySelector('[aria-label="Select all shown tickets"]')`), 'team selection')
  await evaluate(`document.querySelector('[aria-label="Select all shown tickets"]').click()`)
  await waitText('selected')
  await click('Assign')
  await until(() => evaluate(`!!document.querySelector('[aria-label="Assign"] select[aria-label="Team"]')`), 'bulk assign form')
  await fill('[aria-label="Assign"] select[aria-label="Team"]', '9')
  const teamShown = await evaluate(`document.querySelectorAll('.ticket-row-shell [role=checkbox][aria-checked=true]').length`)
  assert(await evaluate(`[...document.querySelectorAll('[aria-label="Assign"] button')].find(b => b.textContent.startsWith('Apply to')).disabled`), 'moving several tickets needs a reason')
  await fill(`[aria-label="Assign"] ${why}`, 'The network team is closed today')
  await click(`Apply to ${teamShown}`)
  await waitText('not changed')
  const { action: bulkAction, teamId: bulkTeam, agentId: bulkAgent, reason: bulkReason } = bulkCalls.at(-1)
  assert.deepEqual({ bulkAction, bulkTeam, bulkAgent, bulkReason }, { bulkAction: 'reassign', bulkTeam: 9, bulkAgent: null, bulkReason: 'The network team is closed today' })
  console.log('PASS: bulk assigning to another team with one reason')
  await navigate('/work/templates')
  await waitText('My templates')
  await click('New template')
  await fill('[aria-label="Template title"]', 'Ask for details')
  await fill('[aria-label="Template text"]', 'About : which network are you on?')
  await evaluate(`{ const field = document.querySelector('[aria-label="Template text"]'); field.focus(); field.setSelectionRange(6, 6) }`)
  await click('Ticket number')
  await until(
    () => evaluate(`document.querySelector('[aria-label="Template text"]').value === 'About {{ticket.number}}: which network are you on?'`),
    'the detail goes in at the cursor',
  )
  await until(
    () => evaluate(`document.activeElement?.getAttribute('aria-label') === 'Template text' && document.activeElement.selectionStart === 23`),
    'the cursor stays after the detail',
  )
  await fill('[aria-label="Status after sending"]', 'WAITING_FOR_EMPLOYEE')
  await click('Save template')
  await waitText('Then: ')
  assert.equal(templates.at(-1).setStatus, 'WAITING_FOR_EMPLOYEE')
  tickets.find((t) => t.id === 144).status = 'ASSIGNED'
  await navigate('/work/tickets/144')
  await until(() => evaluate(`!!document.querySelector('[aria-label="Insert reply template"]')`), 'template picker')
  await evaluate(`document.querySelector('[aria-label="Insert reply template"]').click()`)
  await click('Ask for details')
  await until(() => evaluate(`document.querySelector('[aria-label="Message content"]').value === 'About #144: which network are you on?'`), 'template inserted, placeholders filled')
  await waitText('Only the text was inserted.')
  assert(!(await evaluate(`document.body.textContent.includes('After sending, the status changes to')`)))
  const statusCalls = requests.filter(r => r === 'PATCH /tickets/144/status').length
  await click('Send reply')
  await waitText('About #144: which network are you on?')
  await delay(300)
  assert.equal(requests.filter(r => r === 'PATCH /tickets/144/status').length, statusCalls, 'no status change when the ticket can’t have that status now')
  console.log('PASS: reply templates: create with a follow-up status, insert with placeholders, no status change when it isn’t possible')
  console.log(
    'PASS: agent current assignments, lifecycle work, filtered history, subtask-only work without parent requests',
  )
  tickets.find((t) => t.id === 144).status = 'IN_PROGRESS'
  user = { ...user, id: 32, displayName: 'Layla' }
  await navigate('/work/team')
  await waitText('Tickets of Network support.')
  await waitText('Owned network issue')
  await absent('Former Ali assignment')
  assert(!(await evaluate(`!!document.querySelector('[aria-label="Filter by team"]')`)), 'one team needs no team filter')
  await navigate('/work/tickets/146')
  await waitText('Printer offline')
  await click('Take it')
  await waitText('You have ticket #146 now')
  assert.deepEqual(mutations.at(-1), { path: '/tickets/146/take', body: {} })
  await until(() => evaluate(`document.querySelector('[aria-labelledby="ticket-glance"]').textContent.includes('Layla')`), 'the taker is the agent')
  await until(() => button('Change status'), 'work can start after taking')
  await action('Create subtask')
  await fill('[aria-label="Subtask title"]', 'Check the cable')
  await fill('[aria-label="Assignment team"]', '8')
  await submit()
  await waitText('Check the cable')
  const cable = subtasks.find((s) => s.title === 'Check the cable')
  assert.equal(cable.assignedTeamId, 8)
  assert.equal(cable.assignedAgentId, null)
  await until(() => evaluate(`!!document.querySelector('[aria-label="Take it, subtask #${cable.id}"]')`), 'the ticket offers the free subtask')
  await navigate('/work/subtasks')
  await until(() => evaluate(`!!document.querySelector('[aria-label="Take it, subtask #${cable.id}"]')`), 'the subtask list offers it')
  cable.assignedAgentId = 31
  await evaluate(`document.querySelector('[aria-label="Take it, subtask #${cable.id}"]').click()`)
  await waitText('Ali already has this subtask')
  await until(() => evaluate(`!document.querySelector('[aria-label="Take it, subtask #${cable.id}"]')`), 'the subtask list is refreshed')
  cable.assignedAgentId = null
  await navigate(`/work/subtasks/${cable.id}`)
  await waitText('Nobody yet')
  await click('Take it')
  await waitText(`You have subtask #${cable.id} now`)
  await until(() => evaluate(`document.querySelector('[aria-labelledby="subtask-glance"]').textContent.includes('Layla')`), 'the subtask shows its agent')
  assert(!(await button('Take it')))
  await action('Update subtask')
  await fill('[aria-label="Subtask status"]', 'IN_PROGRESS')
  await submit()
  await until(() => evaluate(`document.querySelector('[data-slot=page-header] .subtask-status')?.textContent === 'In progress'`), 'in-progress subtask status')
  await navigate('/work/subtasks/602')
  await waitText('Delegated firewall check')
  console.log('PASS: an agent sees My team, takes a ticket and a subtask, and is told when someone was faster')
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  })
  await navigate('/work/team')
  await waitText('Owned network issue')
  await until(
    () =>
      evaluate(
        '!document.querySelector(".navigation-drawer[open]")',
      ),
    'mobile sidebar closed',
  )
  assert(
    await evaluate('document.documentElement.scrollWidth <= window.innerWidth'),
  )
  const mobile = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(
    join(tmpdir(), 'eds-operational-mobile.png'),
    Buffer.from(mobile.data, 'base64'),
  )
  const savedTasks = [...subtasks]
  subtasks.push(...Array.from({ length: 61 }, (_, i) => ({ ...makeTask(20000 + i, 143, `Scale subtask ${i}`), status: 'COMPLETED', completedAt: now, completedById: 31 })))
  await navigate('/work/tickets/143')
  await click('Details')
  await waitText('Load older subtasks')
  const taskSection = `document.querySelector('[aria-labelledby="ticket-subtasks"]')`
  await evaluate(`[...${taskSection}.querySelectorAll('button')].find(button => button.textContent === 'Load older subtasks').click()`)
  await waitText('Scale subtask 20')
  await evaluate(`[...${taskSection}.querySelectorAll('button')].find(button => button.textContent === 'Load older subtasks').click()`)
  await waitText('Scale subtask 0')
  assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
  subtasks.splice(0, subtasks.length, ...savedTasks)
  console.log('PASS: independently bounded current-cycle subtasks and mobile continuation')
  await navigate('/work/tickets')
  await click('Filters')
  await fill('[aria-label="Sort tickets"]', 'oldest')
  await until(() => lastTicketList.get('sort') === 'oldest', 'phone filters reach the list')
  await click('Show results')
  await until(() => evaluate(`!document.querySelector('dialog')`), 'phone filters close')
  assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false })
  console.log('PASS: phone filters')
  await navigate('/work/team')
  await waitText('Owned network issue')
  failure = true
  await revalidatePage(evaluate)
  await waitText('Service temporarily unavailable')
  failure = false
  await click('Try again')
  await waitText('Owned network issue')
  const count = refreshCount
  expired = true
  await revalidatePage(evaluate)
  await waitText('Owned network issue')
  await until(() => Promise.resolve(refreshCount > count), 'token renewal')
  loggedIn = false
  await revalidatePage(evaluate)
  await waitText('Use your company email and password.')
  user = { ...user, id: 31, displayName: 'Ali', role: 'AGENT' }
  loggedIn = true
  await navigate('/work/all')
  await waitText('Private infrastructure issue')
  await waitText('Owned network issue')
  await evaluate(`(() => { const s = document.querySelector('select[aria-label="Filter by team"]'); s.value = '9'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await until(() => Promise.resolve(lastTicketList?.get('teamId') === '9'), 'team filter sent')
  await navigate('/work/tickets/145')
  await waitText('Their other tickets')
  await until(() => button('Change status'), 'an agent can work on every ticket')
  // Admins: the same list and ticket, read-only, under /admin.
  user = { ...user, id: 1, displayName: 'Admin', role: 'ADMIN' }
  await navigate('/admin/tickets')
  await waitText('Every ticket in the service desk. Read-only.')
  await waitText('Private infrastructure issue')
  await navigate(`/admin/tickets/145`)
  await waitText('Administrators can read tickets but not change them.')
  assert.equal(await evaluate("[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Change status')"), false)
  console.log('PASS: all-tickets list with filters; agents work on any ticket, admins only read')
  user = { ...user, role: 'ADMIN' }
  loggedIn = true
  const before = requests.length
  await navigate('/work/tickets/143')
  await waitText('This page is not available')
  assert(
    !requests
      .slice(before)
      .some((r) => r.includes('/tickets') || r.includes('/ticket-workspace')),
  )
  await droppedRequestsSettled()
  assert.deepEqual(browserErrors, [])
  console.log(
    'PASS: mobile layout, network retry, 401 recovery/session rejection, admin exclusion, no runtime errors',
  )
  a11y.finish()
  console.log('Operational browser acceptance checks passed.')
  }
} catch (error) {
  await saveFailure({ flow: 'operations', failure: error, port: browser.port, log: serverLog })
  console.error(
    'Browser failure details:',
    await evaluate('document.body.innerText').catch(() => ''),
    browserErrors,
    requests,
    mutations,
  )
  throw error
} finally {
  await cleanUp({
    profile: browser.profile,
    prefix: 'eds-browser-',
    processes: [...browser.processes, preview],
    steps: [
      () => a11y.finish({ check: false }),
      async () => {
        if (socket?.readyState !== WebSocket.OPEN) return
        await send('Browser.close').catch(() => {})
        socket.close()
      },
    ],
  })
}
