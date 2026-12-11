import { createA11y } from './a11y.mjs'
import { operationsVisual } from './visual-stabilization.mjs'
import { aiFixture, aiBrowser } from './ai-browser.mjs'
const ai = aiFixture()
import { revalidatePage } from './revalidation.mjs'
import { operationsPolish } from './ui-polish.mjs'
import { analyticsFixture, analyticsBrowser } from './analytics-browser.mjs'
import { helpFixture } from './help-fixture.mjs'
import { helpBrowser } from './help-browser.mjs'
const analytics = analyticsFixture()
import { pageFixture, historyFixture } from './list-fixture.mjs'
import assert from 'node:assert/strict'
import { communicationFixture, submission } from './communication-fixture.mjs'
import { notificationFixture } from './notification-fixture.mjs'
import { notificationSocketFixture } from './notification-socket-fixture.mjs'
const notifications = notificationFixture()
const liveNotifications = notificationSocketFixture()
const communication = communicationFixture()
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
const a11y = createA11y('operations', () => user.role)

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const executable =
  process.env.BROWSER_PATH ||
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find(existsSync)
assert(executable, 'Set BROWSER_PATH to an installed Chromium browser')
const profile = mkdtempSync(join(tmpdir(), 'eds-browser-'))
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
let previewFailure = ''
preview.stderr.on('data', (data) => {
  previewFailure += data.toString()
})
const browser = spawn(
  executable,
  [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--window-size=1440,1050',
    'about:blank',
  ],
  { windowsHide: true, stdio: 'ignore' },
)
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
const help = helpFixture()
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
  forbidden = false,
  // Turned on for the all-tickets step: every staff role reads every ticket.
  readAll = false
const options = {
  categories: [{ id: 4, name: 'Network' }],
  regions: [{ id: 2, name: 'Beirut' }],
  departments: [{ id: 3, name: 'Operations' }],
  tags: [{ id: 7, name: 'VPN' }],
}
const people = [
  { id: 20, displayName: 'Sara' },
  { id: 21, displayName: 'Omar' },
  { id: 31, displayName: 'Ali' },
  { id: 32, displayName: 'Lead Layla' },
  { id: 33, displayName: 'Mohammad' },
]
const teams = [
  {
    id: 8,
    name: 'Network support',
    scope: 'REGION',
    managerId: 20,
    agents: people.filter((p) => [31, 32].includes(p.id)),
  },
  { id: 9, name: 'Infrastructure', scope: 'GLOBAL', managerId: 21, agents: people.filter((p) => p.id === 33) },
  { id: 10, name: 'Other manager regional network', scope: 'REGION', managerId: 21, agents: people.filter((p) => p.id === 33) },
]
const now = '2026-09-22T08:00:00.000Z'
// The assignment board's team cap; lowered to exercise "search to find others".
let boardCap = Infinity
const person = (id) => people.find((p) => p.id === id) ?? null
const owners = (ticket) => ({
  manager: person(ticket.assignedManagerId),
  team: teams.find((t) => t.id === ticket.assignedTeamId) ?? null,
  agent: person(ticket.assignedAgentId),
})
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
const makeTicket = (id, title, manager = 20, team = 8, agent = 31) => ({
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
  status: team ? 'IN_PROGRESS' : 'NEW',
  requesterId: 10,
  assignedManagerId: manager,
  assignedTeamId: team,
  assignedAgentId: agent,
  createdAt: now,
  updatedAt: now,
  resolvedAt: null,
  closedAt: null,
})
const tickets = [
  makeTicket(142, 'VPN intake', null, null, null),
  makeTicket(143, 'Owned network issue'),
  makeTicket(144, 'Private infrastructure issue', 21, 9, 33),
  makeTicket(145, 'Former Ali assignment', 21, 9, 33),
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
const leads = (team) => user.role === 'AGENT' && user.id === 32 && team === 8
const owned = (t) => user.role === 'MANAGER' && t.assignedManagerId === user.id
const staffRole = () => ['AGENT', 'MANAGER', 'ADMIN', 'SUPER_ADMIN'].includes(user.role)
const readable = (t) => (readAll && staffRole()) || visible(t)
const visible = (t) =>
  user.role === 'MANAGER'
    ? owned(t) || (t.status === 'NEW' && t.assignedManagerId === null)
    : user.role === 'AGENT' &&
      (t.assignedAgentId === user.id || leads(t.assignedTeamId) ||
        (!terminal(t) && subtasks.some(s => s.ticketId === t.id && s.assignedAgentId === user.id && s.createdInCycleId === history[t.id][0].id)))
const taskVisible = (s) =>
  owned(tickets.find((t) => t.id === s.ticketId)) ||
  (user.role === 'AGENT' &&
    (s.assignedAgentId === user.id || leads(s.assignedTeamId)))
function taskView(s) {
  return {
    ...s,
    assignedAgent: person(s.assignedAgentId),
    assignedTeam: teams.find((t) => t.id === s.assignedTeamId) ?? null,
    completedBy: person(s.completedById),
  }
}
function permissions(t) {
  const active = !terminal(t),
    manager = owned(t),
    lead = leads(t.assignedTeamId),
    work =
      manager ||
      lead ||
      (user.role === 'AGENT' && t.assignedAgentId === user.id)
  const transitions = {
    NEW: [],
    ASSIGNED: ['IN_PROGRESS'],
    IN_PROGRESS: ['WAITING_FOR_EMPLOYEE', 'BLOCKED', 'RESOLVED'],
    WAITING_FOR_EMPLOYEE: ['IN_PROGRESS'],
    BLOCKED: ['IN_PROGRESS'],
    RESOLVED: manager ? ['CLOSED'] : [],
    CLOSED: [],
    CANCELLED: [],
  }
  return {
    edit: active && work,
    take:
      user.role === 'MANAGER' &&
      t.status === 'NEW' &&
      t.assignedManagerId === null,
    transfer: active && manager,
    assignTeam: active && manager,
    assignAgent: active && (manager || lead),
    createSubtask: active && (manager || lead),
    reopen: manager && ['RESOLVED', 'CLOSED'].includes(t.status),
    statuses: work ? transitions[t.status] : [],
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
  if (/^\/tickets\/\d+\/ai-suggestions$/.test(path)) {
    const ticket = tickets.find(t => t.id === Number(path.split('/')[2]))
    if (user.role !== 'MANAGER') return [403, {}]
    if (!ticket || !visible(ticket)) return [404, {}]
    return ai.respond(ticket)
  }
  if (path === '/my-work-history') {
    const page = Number(url.searchParams.get('page') || 1)
    const contribution = user.role === 'MANAGER' ? 'RESPONSIBLE_MANAGER' : 'PRIMARY_AGENT'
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
    return [200, { items: rows.slice((page - 1) * 25, page * 25), page, pageSize: 25, hasMore: rows.length > page * 25 }]
  }
  if (path === '/ticket-options') return [200, options]
  if (path === '/ticket-options/teams') return [200, teams.map(({ id, name }) => ({ id, name }))]
  if (path === '/ticket-options/people') {
    const id = Number(url.searchParams.get('id'))
    const search = (url.searchParams.get('search') ?? '').toLowerCase()
    return [200, people.filter((p) => (id ? p.id === id : search.length >= 2 && p.displayName.toLowerCase().includes(search)))]
  }
  if (path === '/ticket-workspace')
    return [
      200,
      { ledTeams: leads(8) ? [{ id: 8, name: 'Network support' }] : [] },
    ]
  if (path === '/ticket-workspace/home') {
    const active = tickets.filter(t => visible(t) && !terminal(t))
    const none = { count: 0, items: [] }
    return [200, {
      open: active.length,
      intake: user.role === 'MANAGER' ? 1 : null,
      overdue: none,
      dueToday: none,
      waiting: none,
      recent: { count: active.length, items: active.slice(0, 5) },
      rating: { days: 30, count: 3, average: 4.33 },
    }]
  }
  if (path === '/tickets/summary') return [200, { counts: [tickets.filter(t => visible(t) && !terminal(t)).length, 1, 1] }]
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
      canLink: !readAll || visible(tickets.find((t) => t.id === id)),
      incident: { affected: incident ? 1 : 0, resolvable: incident ? 1 : 0 },
    }]
  }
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
    if (queue === 'all') {
      const filters = [['teamId', 'assignedTeamId'], ['assignedAgentId', 'assignedAgentId'], ['assignedManagerId', 'assignedManagerId'], ['requesterId', 'requesterId']]
      return [200, pageFixture(tickets.filter((t) => filters.every(([param, field]) => !url.searchParams.has(param) || t[field] === Number(url.searchParams.get(param)))), url)]
    }
    const rows = tickets.filter(visible).map(t => ({ ...t, stale: !terminal(t), isCurrentCollaborator: user.role === 'AGENT' && !terminal(t) && subtasks.some(s => s.ticketId === t.id && s.assignedAgentId === user.id && s.createdInCycleId === history[t.id][0].id) }))
    return [200, pageFixture(rows.filter(t => queue === 'intake' ? t.status === 'NEW' && t.assignedManagerId === null : queue === 'team' ? leads(t.assignedTeamId) : queue === 'primary' ? t.assignedAgentId === user.id : queue === 'collaboration' ? t.isCurrentCollaborator : user.role === 'MANAGER' ? owned(t) : t.assignedAgentId === user.id || t.isCurrentCollaborator), url)]
  }
  if (path === '/tickets/subtasks') return [200, pageFixture(subtasks.filter(s => taskVisible(s) && (!url.searchParams.has('currentWork') || (['TODO', 'IN_PROGRESS'].includes(s.status) && s.createdInCycleId === history[s.ticketId][0].id && !terminal(tickets.find(t => t.id === s.ticketId))))), url)]
  if (/^\/tickets\/\d+\/knowledge-suggestions\/latest$/.test(path)) return [200, { suggestion: null }]
  const boardMatch = path.match(/^\/ticket-workspace\/tickets\/(\d+)\/assignment-board$/)
  if (boardMatch) {
    const t = tickets.find((t) => t.id === Number(boardMatch[1]))
    if (!t || !visible(t)) return [404, { message: 'Ticket not found' }]
    if (!permissions(t).assignAgent) return [403, { message: 'Forbidden' }]
    const teamSearch = (url.searchParams.get('team') ?? '').toLowerCase()
    const matching = (owned(t)
      ? teams.filter((team) => team.managerId === user.id || team.scope === 'GLOBAL')
      : teams.filter((team) => team.id === t.assignedTeamId)
    ).filter((team) => team.name.toLowerCase().includes(teamSearch))
    const eligible = matching.slice(0, boardCap)
    return [200, {
      teamsTruncated: eligible.length < matching.length,
      ticket: { id: t.id, category: 'Network', categorySpecialties: [], assignedTeamId: t.assignedTeamId, assignedAgentId: t.assignedAgentId },
      canChangeTeam: owned(t),
      teams: eligible.map((team) => ({
        id: team.id, name: team.name, scope: team.scope, region: null, specialties: [], matchCount: 0,
        openTickets: 0, agentsTruncated: false,
        agents: team.agents.map((a) => ({ id: a.id, displayName: a.displayName, specialties: [], matchCount: 0, openTickets: 0, inProgressTickets: 0 })),
      })),
    }]
  }
  const lookup = path.match(/^\/ticket-workspace\/(tickets|subtasks)\/(\d+)\/people$/)
  if (lookup) {
    const search = (url.searchParams.get('search') ?? '').toLowerCase()
    const candidates = url.searchParams.get('purpose') === 'manager' ? people.filter(p => [20, 21].includes(p.id) && p.id !== user.id) : teams.find(t => t.id === Number(url.searchParams.get('teamId')))?.agents ?? []
    return [200, search ? candidates.filter(p => p.displayName.toLowerCase().includes(search)).slice(0, 20) : []]
  }
  const submatch = path.match(
    /^\/(?:ticket-workspace|tickets)\/subtasks\/(\d+)$/,
  )
  if (submatch) {
    const s = subtasks.find((item) => item.id === Number(submatch[1]))
    if (!s || !taskVisible(s)) return [404, { message: 'Subtask not found' }]
    const t = tickets.find((t) => t.id === s.ticketId),
      historical = s.createdInCycleId !== history[t.id][0].id,
      frozen = historical || terminal(t),
      manager = owned(t),
      lead = leads(s.assignedTeamId)
    if (request.method === 'GET')
      return [
        200,
        {
          subtask: taskView(s),
          parentVisible: visible(t),
          historical,
          frozen,
          permissions: {
            edit: !frozen,
            assignTeam: !frozen && manager,
            assignAgent: !frozen && (manager || lead),
          },
          teams: !frozen
            ? manager
              ? teams
              : lead
                ? teams.filter((t) => t.id === s.assignedTeamId)
                : []
            : [],
        },
      ]
    mutations.push({ path, body })
    if (conflict) {
      conflict = false
      return [409, { message: 'Stale work' }]
    }
    assert(!frozen)
    if (!(manager || lead)) assert(!('assignedAgentId' in body))
    if (lead && !manager) assert.equal(body.assignedTeamId, s.assignedTeamId)
    Object.assign(s, body)
    s.completedAt = s.status === 'COMPLETED' ? now : null
    s.completedById = s.status === 'COMPLETED' ? user.id : null
    return [200, s]
  }
  const cycleTasks = path.match(/^\/tickets\/(\d+)\/history\/(\d+)\/subtasks$/)
  if (cycleTasks) return [200, pageFixture(subtasks.filter(s => s.ticketId === Number(cycleTasks[1]) && s.createdInCycleId === Number(cycleTasks[2]) && taskVisible(s)).map(taskView), url)]
  const communicationTicket = tickets.find(t => t.id === Number(path.split('/')[2]))
  if (communicationTicket && /\/(messages|internal-notes)/.test(path))
    return communication.respond(request, communicationTicket, history[communicationTicket.id][0], user, readable(communicationTicket), visible(communicationTicket) && (user.role === 'AGENT' || owned(communicationTicket)), readAll && staffRole())
  const match = path.match(
    /^\/(?:ticket-workspace\/)?tickets\/(\d+)(?:\/(history|manager|assignment|status|reopen|subtasks))?$/,
  )
  if (match) {
    const t = tickets.find((t) => t.id === Number(match[1]))
    if (!t || !readable(t)) return [404, { message: 'Ticket not found' }]
    const viewing = !visible(t)
    const p = viewing ? { edit: false, take: false, transfer: false, assignTeam: false, assignAgent: false, createSubtask: false, reopen: false, setPriority: false, decline: false, statuses: [] } : permissions(t)
    if (path.startsWith('/ticket-workspace/'))
      return [
        200,
        {
          permissions: p,
          teams: p.assignAgent
            ? owned(t)
              ? teams.filter((team) => team.managerId === user.id || team.scope === 'GLOBAL')
              : teams.filter((team) => team.id === t.assignedTeamId)
            : [],
          subtaskTeams: p.createSubtask
            ? owned(t) ? teams : teams.filter((team) => team.id === t.assignedTeamId)
            : [],
        },
      ]
    if (match[2] === 'history') {
      const page = historyFixture(history[t.id], url)
      const cycleIds = page.cycles.map(c => c.id)
      const taskPage = pageFixture(subtasks.filter(s => s.ticketId === t.id && cycleIds.includes(s.createdInCycleId) && taskVisible(s)), new URL('http://fixture/'))
      return [200, { ticketId: t.id, currentCycleId: history[t.id][0].id, subtasksAccess: 'ALL', ...page, cycles: page.cycles.map(c => ({ ...c, ownership: c.isEnded ? c.ownership : { ...owners(t), basis: 'CURRENT', capturedAt: null }, subtasks: taskPage.items.filter(s => s.createdInCycleId === c.id).map(taskView), subtasksHasMore: taskPage.hasMore, subtasksNextCursor: taskPage.nextCursor })) }]
    }
    if (request.method === 'GET')
      return [
        200,
        { ...t, ownership: owners(t), currentCycle: history[t.id][0], staffAccess: viewing ? 'VIEWING' : 'WORKING' },
      ]
    mutations.push({ path, body })
    if (conflict) {
      conflict = false
      return [409, { message: 'Stale write' }]
    }
    if (forbidden) {
      forbidden = false
      return [403, { message: 'Responsibility changed' }]
    }
    if (match[2] === 'manager') {
      assert(p.take || p.transfer)
      t.assignedManagerId = body.assignedManagerId
    } else if (match[2] === 'assignment') {
      assert(p.assignAgent)
      if (!p.assignTeam) assert.equal(body.teamId, t.assignedTeamId)
      assert(
        body.agentId === null ||
          teams
            .find((team) => team.id === body.teamId)
            .agents.some((p) => p.id === body.agentId),
      )
      t.assignedTeamId = body.teamId
      t.assignedAgentId = body.agentId
      if (t.status === 'NEW') t.status = 'ASSIGNED'
    } else if (match[2] === 'status') {
      statusBodies.push({ id: t.id, ...body })
      assert(p.statuses.includes(body.status))
      t.status = body.status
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
      history[t.id][0].isCurrent = false
      t.status = 'IN_PROGRESS'
      history[t.id].unshift({
        ...cycle(t, history[t.id].length + 1),
        startReason: body.reason,
      })
    } else if (match[2] === 'subtasks') {
      assert(p.createSubtask)
      if (!p.assignTeam) assert.equal(body.assignedTeamId, t.assignedTeamId)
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
      Object.assign(t, body)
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
const waitText = (text) =>
  until(
    () =>
      evaluate(`document.body.textContent.includes(${JSON.stringify(text)})`),
    text,
  )
async function navigate(path) {
  await send('Page.navigate', { url: `http://127.0.0.1:3000${path}` })
  await delay(150)
}
async function click(text) {
  await until(() => evaluate(`[...document.querySelectorAll('button,a')].some(el => el.textContent.trim() === ${JSON.stringify(text)} && !el.disabled)`), `ready: ${text}`)
  await evaluate(
    `(() => { const el = [...document.querySelectorAll('button,a')].find(el => el.textContent.trim() === ${JSON.stringify(text)}); if (!el || el.disabled) throw Error('Missing or disabled: ' + ${JSON.stringify(text)}); const popover=el.closest('[popover]'); if(popover && !popover.matches(':popover-open')) popover.previousElementSibling.click(); el.click(); })()`,
  )
  await delay(70)
}
let selectionRetentionChecked = false
async function fill(selector, value) {
  if (value && ['[aria-label="Assignment agent"]', '[aria-label="Responsible manager"]'].includes(selector)) {
    const label = selector.includes('Assignment') ? 'Assignment agent' : 'Responsible manager'
    await fill(`[aria-label="${label} search"]`, person(Number(value)).displayName)
    await until(() => evaluate(`[...document.querySelector(${JSON.stringify(selector)}).options].some(o => o.value === ${JSON.stringify(value)} && !o.disabled)`), 'lookup choice')
  }
  await evaluate(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); const prototype = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`,
  )
  await delay(30)
  if (!selectionRetentionChecked && value && selector === '[aria-label="Assignment agent"]') {
    selectionRetentionChecked = true
    await fill('[aria-label="Assignment agent search"]', '')
    await until(() => evaluate(`document.querySelector('[aria-label="Assignment agent"]').selectedOptions[0]?.disabled`), 'selected name retained after clearing search')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Assignment agent"]').selectedOptions[0].textContent.trim()`), person(Number(value)).displayName)
  }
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
  await until(() => existsSync(join(profile, 'DevToolsActivePort')), 'browser')
  const port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split(
    '\n',
  )[0]
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  socket = new WebSocket(
    tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl,
  )
  await new Promise((accept) =>
    socket.addEventListener('open', accept, { once: true }),
  )
  socket.addEventListener('message', async (event) => {
    const data = JSON.parse(event.data)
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
        if ((request.url.includes('/analytics') || request.url.includes('/socket.io/')) && String(error).includes('Invalid InterceptionId')) return
        browserErrors.push(String(error))
        await send('Fetch.failRequest', { requestId, errorReason: 'Failed' })
      }
    }
  })
  await send('Page.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.attachmentConfirmations = []; window.confirm = text => { window.attachmentConfirmations.push(text); return true }' })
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
    await waitText('Confirm')
  }
  if (process.argv.includes('--ai')) {
    await aiBrowser({ fixture: ai, navigate, waitText, evaluate, click, send, until, mutations, browserErrors, setConflict: value => { conflict = value }, setUser: (role, id) => { user = { ...user, role, id } } })
  } else if (process.argv.includes('--visual-stabilization')) {
    await operationsVisual({ until, send, evaluate, navigate, waitText, click, fill, tickets, browserErrors, setUser: (role, id) => { user = { ...user, role, id } }, setFailure: value => { failure = value } })
  } else if (process.argv.includes('--analytics')) {
    await analyticsBrowser({ fixture: analytics, navigate, waitText, evaluate, fill, click, send, setUser: role => { user = { ...user, role } }, browserErrors })
  } else if (process.argv.includes('--list-fallbacks')) {
    const checkRows = async (expected) => {
      await waitText(expected)
      const text = await evaluate("document.querySelector('.ticket-rows').textContent")
      assert(!/(Category|Agent|Manager) #\d+/.test(text), 'No database-ID fallback labels')
    }
    await navigate('/work/tickets'); await checkRows('Primary agent assigned')
    await waitText('Network')
    tickets[1].categoryId = 99999
    tickets[1].assignedAgentId = null
    await navigate('/work/tickets'); await checkRows('Manager owned')
    await waitText('Category unavailable')
    await navigate('/work/intake'); await checkRows('Unclaimed')
    user = { ...user, role: 'AGENT', id: 31 }
    const task = subtasks.find(task => task.ticketId === 143)
    task.assignedAgentId = 31
    task.createdInCycleId = history[143][0].id
    await navigate('/work/tickets'); await checkRows('Collaborating')
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: true })
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
    assert.deepEqual(browserErrors, [])
    console.log('PASS: known/unavailable categories, primary agent, manager, unclaimed and collaborator labels; no raw-ID fallbacks; mobile layout')
  } else if (process.argv.includes('--ui-polish')) {
    await operationsPolish({ send, evaluate, navigate, waitText, click, fill, requests, browserErrors })
  } else {
  const originalUser = user
  const originalLength = tickets.length
  for (const [route, role, id, manager, team, agent] of [
    ['/work/intake', 'MANAGER', 20, null, null, null],
    ['/work/tickets', 'MANAGER', 20, 20, 8, 31],
    ['/work/tickets', 'AGENT', 31, 20, 8, 31],
    ['/work/team', 'AGENT', 32, 20, 8, 31],
  ]) {
    user = { ...originalUser, role, id }
    for (let i = 0; i < 61; i++) tickets.push(makeTicket(1000 + i, `scale queue ${i}`, manager, team, agent))
    await navigate(`${route}?search=scale`)
    await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 25"), 'bounded queue')
    await click('Load more')
    await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 50"), 'queue continuation')
    await click('Load more')
    await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 61"), 'queue final page')
    await waitText('End of results')
    await fill('[aria-label="Search work tickets"]', 'scale queue 60')
    await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 1"), 'queue search resets cursor')
    await navigate(`${route}?search=scale+queue+60`)
    await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 1"), 'queue deep reload')
    tickets.splice(originalLength)
    console.log(`PASS: ${role} ${route} server pages, search reset and deep reload`)
  }
  user = originalUser
  await navigate('/work-history')
  await waitText('Completed VPN verification')
  await waitText('Responsible Manager')
  assert.equal(await evaluate(`document.querySelectorAll('[aria-label="Historical work"] li').length`), 25)
  assert(!await evaluate(`!!document.querySelector('a[href="/work/tickets/800"]')`))
  await waitText('Historical record only')
  await click('Next')
  await waitText('Page 2')
  assert.equal(await evaluate(`document.querySelectorAll('[aria-label="Historical work"] li').length`), 2)
  await click('Previous')
  await waitText('Page 1')
  await fill('select', 'COMPLETED_SUBTASK')
  await waitText('Completed VPN verification')
  await until(() => evaluate(`document.querySelectorAll('[aria-label="Historical work"] li').length === 1`), 'filtered history')
  await fill('input[type="date"]', '2027-01-01')
  await waitText('No work history found')
  await fill('input[type="date"]', '')
  await fill('select', '')
  await waitText('Open ticket')
  await click('Open ticket')
  await waitText('Owned network issue')
  assert(await evaluate(`!!document.querySelector('[aria-label="Breadcrumb"] a[href="/work-history"]')`))
  await evaluate(`document.querySelector('[aria-label="Breadcrumb"] a[href="/work-history"]').click()`)
  await waitText('Work History')
  await click('Open ticket')
  await waitText('Owned network issue')
  console.log('PASS: manager history, completed subtask, pagination, filters, empty state and current ticket navigation')
  user = { ...user, id: 31, role: 'AGENT' }
  await navigate('/work-history')
  await waitText('Primary Agent')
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
  await waitText('Your work at a glance')
  await waitText('Rating of tickets you managed')
  await waitText('4.3')
  await waitText('Unowned intake')
  await waitText('Owned network issue')
  await absent('Private infrastructure issue')
  notifications.add(20, 'REQUESTER_MESSAGE', 143)
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await waitText('The requester replied on ticket #143.')
  await click('The requester replied on ticket #143.')
  await waitText('Owned network issue')
  assert.equal(await evaluate('location.pathname'), '/work/tickets/143')
  console.log('PASS: manager notification panel and authorized ticket navigation')
  {
    const savedUser = user
    await helpBrowser({ fixture: help, navigate, waitText, evaluate, click, fill, setUser: (role, id) => { user = { ...user, role, id } } })
    user = savedUser
  }
  tickets[1].assignedTeamId = 10
  tickets[1].assignedAgentId = null
  await navigate('/work/tickets/143')
  await action('Change assignment')
  await waitBoard()
  assert(!(await evaluate(`!!document.querySelector('input[name="assignment-team"]:checked')`)))
  assert(await evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent === 'Confirm').disabled`))
  assert.deepEqual(await boardTeams(), [8, 9])
  await click('Cancel')
  tickets[1].assignedTeamId = 8
  tickets[1].assignedAgentId = 31
  console.log('PASS: retained ineligible primary team requires explicit eligible selection')
  boardCap = 1
  await action('Change assignment')
  await waitText('most relevant teams')
  assert.deepEqual(await boardTeams(), [8])
  await fill('[aria-label="Search teams by name"]', 'infra')
  await until(async () => JSON.stringify(await boardTeams()) === '[9]', 'team found by name')
  assert(await evaluate(`!!document.querySelector('[aria-label="Search teams by name"]')`))
  await click('Cancel')
  boardCap = Infinity
  console.log('PASS: a cut team list says so and finds the rest by name')
  await navigate('/work/intake')
  await waitText('VPN intake')
  await absent('Owned network issue')
  assert(
    await evaluate(`!!document.querySelector('a[href="/work/tickets/142"]')`),
  )
  await evaluate(`document.querySelector('a[href="/work/tickets/142"]').click()`)
  await waitText('Shared intake.')
  assert(await evaluate(`!!document.querySelector('[aria-label="Breadcrumb"] a[href="/work/intake"]')`))
  await evaluate(`document.querySelector('[aria-label="Breadcrumb"] a[href="/work/intake"]').click()`)
  await waitText('New ticket intake')
  await until(() => evaluate(`!!document.querySelector('a[href="/work/tickets/142"]')`), 'intake ticket row after breadcrumb navigation')
  await evaluate(`document.querySelector('a[href="/work/tickets/142"]').click()`)
  await waitText('Shared intake.')
  await waitText('This conversation is read-only.')
  assert(!(await button('Send message')))
  assert(!await evaluate(`document.body.textContent.includes('Internal notes — support only')`))
  assert(!(await button('Edit details')))
  assert(!(await button('Create subtask')))
  await action('Take responsibility')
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
    'Escape dismisses confirmation',
  )
  assert.equal(mutations.length, 0)
  await action('Take responsibility')
  await click('Confirm')
  await waitText('Change assignment')
  await action('Change assignment')
  await waitBoard()
  assert.deepEqual(await boardTeams(), [8, 9])
  await pickTeam(8)
  await pickAgent(31)
  await click('Confirm')
  await waitText('Assigned')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'IN_PROGRESS')
  await click('Confirm')
  await waitText('In progress')
  await click('Edit details')
  await fill('#ticket-title', 'VPN now owned')
  await click('Save changes')
  await waitText('VPN now owned')
  await until(() => button('Edit details'), 'edit saved')
  await action('Change assignment')
  await pickTeam(9)
  assert(await evaluate(`document.querySelector('input[name="assignment-agent"][value=""]').checked`))
  await click('Confirm')
  await waitText('Infrastructure')
  await action('Change assignment')
  await pickTeam(8)
  await pickAgent(31)
  await click('Confirm')
  await waitText('Network support')
  console.log(
    'PASS: manager intake, managed regional/GLOBAL choices, other-manager regional exclusion, explicit incompatible-agent clearing, status and metadata',
  )
  await waitText('Internal notes — support only')
  await fill('[aria-label="Message content"]', 'Manager public update')
  await selectAttachment('[aria-label="Conversation"] input[type=file]', 'support.txt')
  await fill('[aria-label="Internal note content"]', 'Private draft survives public posting')
  await click('Send message')
  await waitText('Manager public update')
  {
    const article = help.articles.find((item) => item.status === 'PUBLISHED')
    assert(article, 'help flow published an article earlier')
    await evaluate(`[...document.querySelectorAll('[aria-label="Conversation"] button')].find(b => b.textContent.includes('Attach help article')).click()`)
    await fill('[aria-label="Conversation"] [aria-label="Search help articles"]', 'vpn')
    await click('Connect to the VPN from home')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Message content"]').value`), `Help article: Connect to the VPN from home /help/${article.id}`)
    await click('Send message')
    await until(() => evaluate(`!!document.querySelector('[aria-label="Conversation"] a[href="/help/${article.id}"]')`), 'article link in message')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Conversation"] a[href="/help/${article.id}"]').textContent`), 'Open article')
    const ticket = tickets.find((t) => t.id === 142)
    const saved = ticket.status
    ticket.status = 'RESOLVED'
    await revalidatePage(evaluate)
    await until(() => evaluate(`!!document.querySelector('a[href="/help/new?fromTicket=142"]')`), 'create draft article link')
    ticket.status = saved
    await revalidatePage(evaluate)
    console.log('PASS: agents attach a published help article to a reply (sent as a link) and can draft an article from a resolved ticket')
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
  await click('Add internal note')
  await waitText('Private diagnosis')
  assert.equal(await evaluate(`document.querySelectorAll('[aria-label="Internal notes \u2014 support only"] .communication-records > li').length`), 62)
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
  await click('Confirm')
  await waitText('Manager-created work')
  const created = subtasks.find((s) => s.title === 'Manager-created work')
  await navigate(`/work/subtasks/${created.id}`)
  await waitText('Manager-created work')
  await action('Update subtask')
  await fill('[aria-label="Subtask status"]', 'COMPLETED')
  await click('Confirm')
  await until(() => evaluate(`document.querySelector('.page-heading .muted')?.textContent === 'Completed'`), 'completed subtask status')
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
  await until(() => evaluate(`document.querySelector('[aria-label="Also resolve affected tickets"]')?.checked === true`), 'resolve affected tickets ticked by default')
  assert(
    await evaluate(
      `[...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='Confirm').disabled`,
    ),
  )
  await fill('[aria-label="Resolution summary"]', ' \t ')
  assert(
    await evaluate(
      `[...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='Confirm').disabled`,
    ),
  )
  await fill('[aria-label="Resolution summary"]', 'Updated network client')
  assert(
    !(await evaluate(
      `[...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='Confirm').disabled`,
    )),
  )
  await click('Confirm')
  await waitText('This ticket is read-only.')
  assert.equal(statusBodies.at(-1).resolveLinked, true, 'incident resolution asks to resolve affected tickets')
  console.log('PASS: major incident banner, affected tickets resolved with the incident by default')
  assert(!(await button('Edit details')))
  assert(!(await button('Change assignment')))
  assert(!(await button('Create subtask')))
  await action('Reopen ticket')
  await fill('[aria-label="Reopening reason"]', 'Issue returned')
  await click('Confirm')
  await waitText('Reopening #1')
  assert.equal(history[142].length, 2)
  console.log(
    'PASS: manager subtask creation/completion, full history, frozen old work, terminal restrictions and reopen',
  )
  conflict = true
  await action('Change assignment')
  await click('Confirm')
  await waitText('Reload ticket')
  const writes = mutations.length
  await delay(150)
  assert.equal(mutations.length, writes)
  await click('Reload ticket')
  await waitText('VPN now owned')
  forbidden = true
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'BLOCKED')
  await click('Confirm')
  await waitText('You do not have access')
  await click('Cancel')
  await action('Transfer responsibility')
  await fill('[aria-label="Responsible manager"]', '21')
  await click('Confirm')
  await waitText('My Work')
  await absent('VPN now owned')
  await navigate('/work/tickets/142')
  await waitText('could not be found')
  console.log(
    'PASS: explicit 409 reload without write retry, 403 handling, transfer removes former-owner access',
  )
  user = { ...user, id: 31, displayName: 'Ali', role: 'AGENT' }
  notifications.add(31, 'SUBTASK_ASSIGNED', 144, 604)
  notifications.add(31, 'PRIMARY_AGENT_ASSIGNED', 145)
  await navigate('/work/tickets')
  await waitText('Assigned and collaborating tickets')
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
  await waitText('could not be found')
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await waitText('You were assigned ticket #145.')
  await evaluate(`document.querySelector('[aria-label="Close dialog"]').click()`)
  console.log('PASS: agent unread badge, subtask notification navigation and lost-access history without restored authority')
  await navigate('/work/tickets/143')
  await waitText('Owned network issue')
  await absent('Delegated firewall check')
  assert(!(await button('Create subtask')))
  assert(!(await button('Change assignment')))
  assert(!(await button('Transfer responsibility')))
  assert(!(await button('Reopen ticket')))
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'BLOCKED')
  await click('Confirm')
  await waitText('Blocked')
  await action('Change status')
  await fill('[aria-label="Next ticket status"]', 'IN_PROGRESS')
  await click('Confirm')
  await waitText('In progress')
  const requestStart = requests.length
  await navigate('/work/subtasks/604')
  await waitText('Private parent delegated work')
  await absent('Private infrastructure issue')
  assert(
    !requests.slice(requestStart).some((r) => /GET \/tickets(?:$|\/)/.test(r)),
  )
  await action('Update subtask')
  assert(
    !(await evaluate(
      `!!document.querySelector('[aria-label="Assignment team"]')`,
    )),
  )
  await fill('[aria-label="Subtask status"]', 'COMPLETED')
  await click('Confirm')
  await until(() => evaluate(`document.querySelector('.page-heading .muted')?.textContent === 'Completed'`), 'completed subtask status')
  assert.equal(subtasks.find((s) => s.id === 604).completedById, 31)
  await navigate('/work/subtasks/603')
  await waitText('Historical work. This subtask is read-only.')
  assert(!(await button('Update subtask')))
  await navigate('/work/tickets/144')
  await waitText('Private infrastructure issue')
  assert(!(await button('Change status')))
  assert(!(await button('Change assignment')))
  assert(!(await button('Edit details')))
  await waitText('Internal notes — support only')
  await fill('[aria-label="Message content"]', 'Collaborator public update')
  await click('Send message')
  await waitText('Collaborator public update')
  await until(() => evaluate(`!!document.querySelector('[aria-label="Internal note content"]')`), 'collaborator notes')
  await fill('[aria-label="Internal note content"]', 'Collaborator internal finding')
  await click('Add internal note')
  await waitText('Collaborator internal finding')
  assert(!(await button('Reopen ticket')))
  console.log('PASS: completed current-cycle collaborator reads parent and participates without primary-agent authority')
  await navigate('/work/tickets')
  await waitText('Save current view')
  assert.equal(lastTicketList.get('sort'), null, 'support queues default to the server most-urgent order')
  await until(() => evaluate(`!!document.querySelector('.stale-badge')`), 'stale badge on quiet active tickets')
  await fill('[aria-label="Sort tickets"]', 'oldest')
  await until(() => lastTicketList.get('sort') === 'oldest', 'sort sent to the list')
  await fill('[aria-label="Filter by response target"]', 'overdue')
  await until(() => lastTicketList.get('sla') === 'overdue', 'filter sent to the list')
  await click('Save current view')
  await fill('[aria-label="View name"]', 'Old overdue')
  await click('Save')
  await waitText('Old overdue')
  assert.deepEqual(savedViews.at(-1), { id: savedViews.at(-1).id, page: 'mine', name: 'Old overdue', filters: { sla: 'overdue', sort: 'oldest' }, updatedAt: savedViews.at(-1).updatedAt })
  assert(!(await button('Save current view')), 'a view matching the filters is shown as active instead')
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
  const shown = await evaluate(`document.querySelectorAll('.ticket-row-selectable input:checked').length`)
  assert(shown >= 2, 'several tickets selected')
  const offered = await evaluate(`[...document.querySelector('[aria-label="Bulk action"]').options].map(o => o.value)`)
  assert.deepEqual(offered, ['', 'status'], 'a plain agent may only change status in bulk')
  await fill('[aria-label="Bulk action"]', 'status')
  await fill('[aria-label="New status"]', 'BLOCKED')
  await click(`Apply to ${shown}`)
  await waitText('stay selected')
  assert.equal(bulkCalls.at(-1).action, 'status')
  assert.equal(bulkCalls.at(-1).status, 'BLOCKED')
  assert.equal(bulkCalls.at(-1).tickets.length, shown)
  assert(bulkCalls.at(-1).tickets.every(t => typeof t.expectedUpdatedAt === 'string'), 'each ticket sent with the version on screen')
  await waitText('You do not have permission to modify this ticket')
  await until(() => evaluate(`document.querySelectorAll('.ticket-row-selectable input:checked').length === ${shown - 1}`), 'only refused tickets stay selected')
  console.log('PASS: bulk status change with per-ticket results; refused tickets stay selected')
  await navigate('/work/templates')
  await waitText('My templates')
  await click('New template')
  await fill('[aria-label="Template title"]', 'Ask for details')
  await fill('[aria-label="Template text"]', 'About {{ticket.number}}: which network are you on?')
  await fill('[aria-label="Status after sending"]', 'WAITING_FOR_EMPLOYEE')
  await click('Save template')
  await waitText('Then: ')
  assert.equal(templates.at(-1).setStatus, 'WAITING_FOR_EMPLOYEE')
  await navigate('/work/tickets/144')
  await until(() => evaluate(`!![...(document.querySelector('[aria-label="Insert reply template"]')?.options ?? [])].find(o => o.textContent === 'Ask for details')`), 'template picker')
  await fill('[aria-label="Insert reply template"]', String(templates.at(-1).id))
  await until(() => evaluate(`document.querySelector('[aria-label="Message content"]').value === 'About #144: which network are you on?'`), 'template inserted, placeholders filled')
  // A collaborator may reply but not change status: only the text goes in.
  await waitText('Only the text was inserted.')
  assert(!(await evaluate(`document.body.textContent.includes('After sending, the status will change to')`)))
  const statusCalls = requests.filter(r => r === 'PATCH /tickets/144/status').length
  await click('Send message')
  await waitText('About #144: which network are you on?')
  await delay(300)
  assert.equal(requests.filter(r => r === 'PATCH /tickets/144/status').length, statusCalls, 'no status change without the right to make it')
  console.log('PASS: reply templates: create with a follow-up status, insert with placeholders, no status change without permission')
  console.log(
    'PASS: agent current assignments, lifecycle work, filtered history, subtask-only work without parent requests',
  )
  user = { ...user, id: 32, displayName: 'Lead Layla' }
  await navigate('/work/team')
  await waitText('Led-team tickets')
  await waitText('Owned network issue')
  await absent('Private infrastructure issue')
  await navigate('/work/tickets/143')
  await waitText('Owned network issue')
  assert(!(await button('Transfer responsibility')))
  assert(!(await button('Reopen ticket')))
  await absent('Delegated firewall check')
  await action('Change assignment')
  await waitBoard()
  assert(await evaluate(`[...document.querySelectorAll('input[name="assignment-team"]')].every(i => i.disabled)`))
  assert(
    !(await evaluate(
      `document.querySelector('dialog').textContent.includes('Infrastructure')`,
    )),
  )
  await pickAgent(32)
  await click('Confirm')
  await waitText('Lead Layla')
  await action('Create subtask')
  await fill('[aria-label="Subtask title"]', 'Lead-created work')
  assert(
    await evaluate(
      `document.querySelector('[aria-label="Assignment team"]').disabled`,
    ),
  )
  await fill('[aria-label="Assignment agent"]', '31')
  await click('Confirm')
  await waitText('Lead-created work')
  const leadTask = subtasks.find((s) => s.title === 'Lead-created work')
  assert.equal(leadTask.assignedTeamId, 8)
  await navigate(`/work/subtasks/${leadTask.id}`)
  await action('Update subtask')
  assert(
    await evaluate(
      `document.querySelector('[aria-label="Assignment team"]').disabled`,
    ),
  )
  await fill('[aria-label="Assignment agent"]', '32')
  await fill('[aria-label="Subtask status"]', 'IN_PROGRESS')
  await click('Confirm')
  await until(() => evaluate(`document.querySelector('.page-heading .muted')?.textContent === 'In progress'`), 'in-progress subtask status')
  await navigate('/work/subtasks/602')
  await waitText('could not be found')
  console.log(
    'PASS: Team Lead relationship-based queue, own-team routing/subtasks, no cross-team or manager controls',
  )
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
  await waitText('Load older subtasks')
  const taskSection = `[...document.querySelectorAll('section')].find(section => section.querySelector('h2')?.textContent === 'Current-cycle subtasks')`
  await evaluate(`[...${taskSection}.querySelectorAll('button')].find(button => button.textContent === 'Load older subtasks').click()`)
  await waitText('Scale subtask 20')
  await evaluate(`[...${taskSection}.querySelectorAll('button')].find(button => button.textContent === 'Load older subtasks').click()`)
  await waitText('Scale subtask 0')
  assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
  subtasks.splice(0, subtasks.length, ...savedTasks)
  console.log('PASS: independently bounded current-cycle subtasks and mobile continuation')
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
  await waitText('Welcome back')
  // All tickets: an agent reads a ticket they don't work, read-only.
  readAll = true
  user = { ...user, id: 31, displayName: 'Ali', role: 'AGENT' }
  loggedIn = true
  await navigate('/work/all')
  await waitText('Private infrastructure issue')
  await waitText('Owned network issue')
  await evaluate(`(() => { const s = document.querySelector('select[aria-label="Filter by team"]'); s.value = '9'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await until(() => Promise.resolve(lastTicketList?.get('teamId') === '9'), 'team filter sent')
  const unworked = tickets.find((t) => !visible(t))
  assert.ok(unworked, 'a ticket Ali does not work')
  await navigate(`/work/tickets/${unworked.id}`)
  await waitText('You can view this ticket. Only the people working on it can change it.')
  await waitText('Previous tickets of this requester')
  assert.equal(await evaluate("[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Change status')"), false)
  // Admins: the same list and ticket, read-only, under /admin.
  user = { ...user, id: 1, displayName: 'Admin', role: 'ADMIN' }
  await navigate('/admin/tickets')
  await waitText('Every ticket in the service desk, read-only.')
  await waitText('Private infrastructure issue')
  await navigate(`/admin/tickets/${unworked.id}`)
  await waitText('Administrators can read tickets but not change them.')
  assert.equal(await evaluate("[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Change status')"), false)
  console.log('PASS: all-tickets list with filters; agent and admin read-only ticket pages')
  readAll = false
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
  assert.deepEqual(browserErrors, [])
  console.log(
    'PASS: mobile layout, network retry, 401 recovery/session rejection, admin exclusion, no runtime errors',
  )
  a11y.finish()
  console.log('Operational browser acceptance checks passed.')
  }
} catch (error) {
  console.error(
    'Browser failure details:',
    await evaluate('document.body.innerText').catch(() => ''),
    browserErrors,
    requests,
    mutations,
  )
  throw error
} finally {
  a11y.finish({ check: false })
  if (socket?.readyState === WebSocket.OPEN) {
    await send('Browser.close').catch(() => {})
    socket.close()
  }
  browser.kill()
  preview.kill()
  await delay(500)
  if (
    resolve(profile).startsWith(resolve(tmpdir()) + sep) &&
    profile.includes('eds-browser-')
  ) {
    rmSync(profile, {
      recursive: true,
      force: true,
      maxRetries: 30,
      retryDelay: 200,
    })
  }
}
