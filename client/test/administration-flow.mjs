import { createA11y } from './a11y.mjs'
import { administrationVisual } from './visual-stabilization.mjs'
import { revalidatePage } from './revalidation.mjs'
import { loadingFeedbackChecks } from './loading-feedback.mjs'
import { phoneBrowserChecks } from './phone-browser.mjs'
import { lifecycleUxChecks } from './lifecycle-ux.mjs'
import { administrationRefinementChecks } from './administration-refinement.mjs'
import { shellProfileChecks } from './shell-profile.mjs'
import { setupPolishChecks } from './setup-polish.mjs'
import { accountSecurityChecks } from './account-security.mjs'
import { administrationPolish } from './ui-polish.mjs'
import { accountDirectoryChecks } from './account-directory.mjs'
import { manualPolish } from './manual-polish.mjs'
import { pageFixture } from './list-fixture.mjs'
import { notificationSocketFixture } from './notification-socket-fixture.mjs'
import { setMultiSelectFilter } from './multi-select-filter.mjs'
import assert from 'node:assert/strict'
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
const a11y = createA11y(['administration', ...process.argv.slice(2).map((arg) => arg.replace(/^--/, ''))].join('-'), () => user.role)
const liveNotifications = notificationSocketFixture()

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
    ...(process.argv.includes('--dev') ? [] : ['preview']),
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
const bootstrapMode = process.argv.includes('--bootstrap')
const directoryMode = process.argv.includes('--account-directory')
let directoryDelay = 0, creationMailFailure = false
let directoryPageSize
let refinementFailure
let securityActionFailure = false
let bootstrapComplete = false, bootstrapAccount = null, setupChecks = 0
let setupDelay = 0, setupFailure = null, setupDeliveryFailed = false
let requesterDenial = false
const requests = []
const mutations = []
const announcements = []
const settings = { aiDraftAssistance: true, aiVoiceDictation: true, aiRoutingSuggestions: false, aiKnowledgeSuggestions: true, helpSearchMode: 'HYBRID', autoCloseAfterHours: 72, autoCloseWarningHours: 24, waitingReminderAfterHours: 48, waitingReminderMax: 2, waitingAutoCloseAfterHours: 168, notificationEmailDelaySeconds: 120, helpSearchHourlyLimit: 20, helpSearchDailyLimit: 1000, defaultPriority: 'MEDIUM', slaCriticalResponseMinutes: 60, slaCriticalResolutionMinutes: 480, slaHighResponseMinutes: 240, slaHighResolutionMinutes: 960, slaMediumResponseMinutes: 480, slaMediumResolutionMinutes: 2400, slaLowResponseMinutes: 960, slaLowResolutionMinutes: 4800, slaCriticalAroundClock: true, businessTimezone: 'UTC', businessDays: [1, 2, 3, 4, 5], businessDayStartMinute: 540, businessDayEndMinute: 1020, staleTicketDays: 3, slaManagerEscalationHours: 4, approvalReminderHours: 48, approvalReminderMax: 2, approvalEscalationDays: 5, backupEnabled: true, backupTimeMinute: 120, mfaRequiredManagers: false, mfaRequiredAgents: false, mfaRequiredEmployees: false }
let backupsStarted = 0
const systemHealth = () => ({
  checkedAt: new Date().toISOString(),
  server: { startedAt: new Date().toISOString(), uptimeSeconds: 3600, nodeVersion: 'v24.0.0', memoryMb: 120 },
  database: { ok: true, latencyMs: 2 },
  workers: [],
  queues: {
    emails: { waiting: 0, failed: 0, sentLast24h: 0 },
    invitations: { waiting: 0, failed: 0 },
    helpEmbeddings: { waiting: 0 },
    documentProcessing: { waiting: 0, processing: 0, failed: 0 },
    knowledgeEmbeddings: { waiting: 0, failed: 0 },
  },
  backup: {
    configured: true, problem: null, target: 'Local folder (development)', enabled: true, timeMinute: settings.backupTimeMinute,
    timezone: 'UTC', keyId: 'flow-key', alert: backupsStarted === 0, stale: backupsStarted === 0, running: false,
    nextRunAt: new Date(Date.now() + 3600_000).toISOString(),
    lastSuccess: backupsStarted ? { id: 1, finishedAt: new Date().toISOString(), sizeBytes: 500_000, objectName: 'daily/2026-12-10T020000Z-run1.dump.enc', sha256: 'a'.repeat(64) } : null,
    lastRun: backupsStarted ? { id: 1, trigger: 'MANUAL', status: 'SUCCEEDED', startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), error: null } : null,
    lastVerify: null,
    tools: { ok: true, pgDump: '17.7', database: '17.12', message: 'pg_dump 17.7 can back up PostgreSQL 17.12.' },
    storage: { retainedBytes: 0, retainedCount: 0, projectedBytes: 6_000_000, limitBytes: 5 * 1024 ** 3, warnBytes: 4 * 1024 ** 3, fitInLimit: 10737, warning: false },
  },
  services: { mail: { configured: true }, docling: { configured: false }, gemini: { configured: false } },
})
let user = {
  id: 1,
  displayName: 'Admin user',
  role: 'ADMIN',
  email: 'admin@example.test',
}
let refreshCount = 0,
  expired = false,
  failure = false,
  failureCode = 409,
  rejectMutation = false
let catalogDelay = 0
const adminApprovalActions = []
const ownershipTransfers = []
const pendingApproval = (id, title, requester, blocked) => ({
  id,
  ticketId: 500 + id,
  title,
  category: 'Hardware',
  requester,
  submittedAt: '2026-12-01T09:00:00.000Z',
  requestedAt: '2026-12-01T09:00:00.000Z',
  rule: 'PRIMARY',
  source: 'LINE_MANAGERS',
  approvers: [{ id: 90 + id, user: { id: 6, displayName: 'Manager Sara' }, active: false, slot: 'PRIMARY', askedAt: '2026-12-01T09:00:00.000Z', decision: null, escalatedAt: null }],
  blocked,
  waitingForRequester: id === 1,
})
const adminApprovals = [
  pendingApproval(1, 'New laptop for Eve', { id: 3, displayName: 'Employee Eve' }, null),
  pendingApproval(2, 'Monitor for the admin', { id: 1, displayName: 'Admin user' }, 'OWN_REQUEST'),
]
const accounts = [
  {
    id: 1,
    displayName: 'Admin user',
    email: 'admin@example.test',
    role: 'ADMIN',
    status: 'ACTIVE',
    region: null,
    department: null,
  },
  {
    id: 2,
    displayName: 'Root user',
    email: 'root@example.test',
    role: 'SUPER_ADMIN',
    status: 'ACTIVE',
    region: null,
    department: null,
  },
  {
    id: 3,
    displayName: 'Employee Eve',
    email: 'eve@example.test',
    role: 'EMPLOYEE',
    status: 'ACTIVE',
    region: { id: 1, name: 'Beirut' },
    department: { id: 1, name: 'Operations' },
  },
  {
    id: 4,
    displayName: 'Agent Ali',
    email: 'ali@example.test',
    role: 'AGENT',
    status: 'ACTIVE',
    region: null,
    department: null,
  },
  {
    id: 5,
    displayName: 'Agent Maya',
    email: 'maya@example.test',
    role: 'AGENT',
    status: 'ACTIVE',
    region: null,
    department: null,
  },
  {
    id: 6,
    displayName: 'Manager Sara',
    email: 'sara@example.test',
    role: 'MANAGER',
    status: 'ACTIVE',
    region: null,
    department: null,
  },
  {
    id: 7,
    displayName: 'Inactive agent',
    email: 'inactive@example.test',
    role: 'AGENT',
    status: 'INACTIVE',
    region: null,
    department: null,
  },
]
accounts.forEach(account => { account.activatedAt = '2026-01-01T00:00:00Z' })
const catalogs = {
  regions: [{ id: 1, name: 'Beirut' }],
  departments: [{ id: 1, name: 'Operations' }],
  specialties: [{ id: 1, name: 'Networking' }],
}
const configuration = { categories: [], tags: [] }
const routingConfiguration = {
  enabled: false,
  strategy: 'EQUAL_ROUND_ROBIN',
  categories: [
    {
      id: 1,
      name: 'Hardware',
      archivedAt: null,
      specialties: [
        { id: 1, name: 'Laptop Repair', archivedAt: null },
        {
          id: 3,
          name: 'Legacy specialty',
          archivedAt: '2026-01-01T00:00:00Z',
        },
      ],
    },
    { id: 2, name: 'Network', archivedAt: null, specialties: [] },
    {
      id: 3,
      name: 'Retired category',
      archivedAt: '2026-01-01T00:00:00Z',
      specialties: [
        { id: 3, name: 'Legacy specialty', archivedAt: null },
      ],
    },
  ],
  specialties: [
    { id: 1, name: 'Laptop Repair', archivedAt: null },
    { id: 2, name: 'Desktop Support', archivedAt: null },
    { id: 3, name: 'Legacy specialty', archivedAt: '2026-01-01T00:00:00Z' },
  ],
}
const specialtyLinks = new Map()
const teams = []
const member = (id) => {
  const {
    id: userId,
    displayName,
    role,
    status,
  } = accounts.find((a) => a.id === id)
  return { userId, user: { id: userId, displayName, role, status } }
}
const viewTeam = (t) => ({
  ...t,
  region: catalogs.regions.find((r) => r.id === t.regionId) ?? null,
  teamLead: accounts.find((a) => a.id === t.teamLeadId) ?? null,
  managers: t.managerId
    ? [
        {
          managerId: t.managerId,
          manager: accounts.find((a) => a.id === t.managerId),
        },
      ]
    : [],
  specialties: (specialtyLinks.get(`teams/${t.id}`) ?? []).map(id => ({ specialty: catalogs.specialties.find(item => item.id === id) })),
})
let securitySession = true
let securitySequence = 0
let securityRateLimit = false
let publicSecurityFailure = null
let securityDelay = 0
let securityNetworkFailure = false
const securityMail = []
const securityPasswords = new Map()
function sendSecurityMail(account, type) {
  const token = `fixture-${++securitySequence}`
  securityMail.push({ account, type, token, used: false })
  return token
}
function response(request) {
  const url = new URL(request.url), path = url.pathname,
    body = request.postData ? JSON.parse(request.postData) : {}
  requests.push(`${request.method} ${path}`)
  if (/^\/auth\/(activate|reset-password|forgot-password|resend-activation)$/.test(path) && publicSecurityFailure) {
    const result = publicSecurityFailure; publicSecurityFailure = null; return result
  }
  if (path === '/auth/activate' || path === '/auth/reset-password') {
    const type = path.endsWith('activate') ? 'activation' : 'reset'
    const message = securityMail.find(m => m.token === body.token && m.type === type && !m.used)
    if (!message) return [400, { message: 'Invalid, expired or used link' }]
    if (bootstrapMode) bootstrapComplete = true
    message.used = true
    message.account.activatedAt = new Date().toISOString()
    securityPasswords.set(message.account.email, body.newPassword)
    securitySession = false
    return [201, { message: 'Password saved. Sign in to continue.' }]
  }
  if (path === '/auth/forgot-password' || path === '/auth/resend-activation') {
    if (securityRateLimit) return [429, { message: 'Too many requests' }]
    const account = accounts.find(a => a.email === body.email)
    if (account) sendSecurityMail(account, path.endsWith('forgot-password') ? 'reset' : 'activation')
    return [201, { message: 'If an eligible account exists, instructions have been sent.' }]
  }
  if (path === '/auth/login') {
    const account = accounts.find(a => a.email === body.email)
    if (!account?.activatedAt || securityPasswords.get(body.email) !== body.password) return [401, { message: 'Invalid credentials' }]
    user = account; securitySession = true
    return [201, { accessToken: 'security-session', user }]
  }
  if (path === '/auth/setup/status') { setupChecks++; return [200, { available: bootstrapMode && !bootstrapComplete }] }
  if (path === '/auth/setup') {
    if (setupFailure) { const result = setupFailure; setupFailure = null; return result }
    assert(!('password' in body)); assert(!('confirmPassword' in body))
    if (body.setupSecret !== 'fixture-installation-secret') return [403, { message: 'Invalid setup credentials' }]
    if (bootstrapComplete || (bootstrapAccount && !body.restart)) return [409, { message: 'Setup could not be started. Check installation state and details.' }]
    if (!bootstrapAccount) { bootstrapAccount = { id: 900, role: 'SUPER_ADMIN', activatedAt: null }; accounts.push(bootstrapAccount) }
    Object.assign(bootstrapAccount, { displayName: body.displayName.trim(), jobTitle: body.jobTitle.trim(), email: body.email.trim().toLowerCase() })
    securityMail.filter(m => m.account.id === bootstrapAccount.id).forEach(m => { m.used = true })
    sendSecurityMail(bootstrapAccount, 'activation')
    const delivery = setupDeliveryFailed ? 'FAILED' : 'SENT'
    setupDeliveryFailed = false
    return [201, { delivery }]
  }
  const securityAction = path.match(/^\/auth\/accounts\/(\d+)\/(reset-password|resend-activation)$/)
  if (securityAction) {
    if (securityActionFailure) { securityActionFailure = false; return [503, { message: 'Email service temporarily unavailable.' }] }
    assert.deepEqual(body, {})
    sendSecurityMail(accounts.find(a => a.id === Number(securityAction[1])), securityAction[2] === 'reset-password' ? 'reset' : 'activation')
    return [201, { delivery: 'SENT' }]
  }
  if (path === '/auth/refresh') {
    if (!securitySession) return [401, { message: 'Invalid session' }]

    refreshCount++
    return [201, { accessToken: `token-${refreshCount}`, user }]
  }
  if (path === '/notifications') return [200, { items: [], hasMore: false, nextCursor: null }]
  if (path === '/auth/sessions') return [200, []]
  if (path === '/notifications/unread-count') return [200, { count: 0 }]
  if (path === '/approvals/summary') return [200, { pending: 0, asked: false }]
  if (path === '/notifications/preferences') return [200, { items: [{ type: 'RESOLVED', email: true }] }]
  if (expired) {
    expired = false
    return [401, { message: 'Expired access' }]
  }
  if (failure && request.method === 'GET')
    return [503, { message: 'Administration temporarily unavailable' }]
  if (path === '/ticket-workspace' && user.role === 'AGENT')
    return [200, { ledTeams: [] }]
  if (process.argv.includes('--identity-lifecycle')) {
    const own = { id: 42, requesterId: user.id, title: 'Own support request', description: 'Help please', status: 'NEW', priority: 'MEDIUM', categoryId: 1, allRegions: true, allDepartments: true, tagIds: [], affectedRegionIds: [], affectedDepartmentIds: [], assignedManagerId: null, assignedTeamId: null, assignedAgentId: null, ownership: {manager:null,team:null,agent:null}, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), currentCycle: null }
    if (path === '/ticket-workspace') return [200, {ledTeams:[]}]
    if (path === '/ticket-options') return [200, {categories:[{id:1,name:'IT'}],tags:[],regions:[],departments:[]}]
    if (path === '/tickets/summary') return [200, {counts:[1,0,0]}]
    if (path === '/tickets') { assert.equal(url.searchParams.get('queue'), 'requests'); return [200, {items:[own],hasMore:false,nextCursor:null}] }
    if (path === '/tickets/42') return [200, own]
    if (path === '/tickets/42/history') return [200, {ticketId:42,cycles:[],currentCycleId:null,subtasksAccess:'NONE',hasMore:false,nextCursor:null}]
    if (path === '/tickets/42/attachments') return [200, []]
    if (path === '/tickets/42/messages') return [200, {records:[],cycles:[],canPost:true,canReadNotes:false,hasMore:false,nextCursor:null}]
  }
  if (requesterDenial && request.method === 'GET') {
    if (path === '/tickets/142' || path === '/tickets/142/history') return [404, { message: 'Ticket not found' }]
    if (path === '/ticket-options') return [200, { categories: [], tags: [], regions: [], departments: [] }]
  }
  assert(
    !path.startsWith('/tickets') &&
      !path.startsWith('/ticket-workspace') &&
      !path.startsWith('/ticket-options'),
    'Administrative UI requested ticket data',
  )
  if (path === '/announcements/active')
    return [200, { announcements: announcements.filter((a) => a.state === 'ACTIVE').map(({ id, message, level, startsAt, endsAt, updatedAt }) => ({ id, message, level, startsAt, endsAt, updatedAt })) }]
  if (path === '/announcements' && request.method === 'GET') return [200, { announcements }]
  if (path === '/announcements' && request.method === 'POST') {
    const now = new Date().toISOString()
    const item = { id: announcements.length + 1, ...body, startsAt: now, createdAt: now, updatedAt: now, state: 'ACTIVE', createdBy: null, updatedBy: null }
    announcements.push(item)
    return [201, item]
  }
  const ending = /^\/announcements\/(\d+)\/end$/.exec(path)
  if (ending && request.method === 'POST') {
    const item = announcements.find((a) => a.id === Number(ending[1]))
    Object.assign(item, { state: 'ENDED', endsAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    return [201, item]
  }
  if (path === '/system-health' && request.method === 'GET') return user.role === 'SUPER_ADMIN' ? [200, systemHealth()] : [403, { message: 'Forbidden' }]
  if (path === '/system-health/backups' && request.method === 'POST') {
    if (user.role !== 'SUPER_ADMIN') return [403, { message: 'Forbidden' }]
    backupsStarted++
    return [202, { runId: 1, status: 'RUNNING', startedAt: new Date().toISOString() }]
  }
  if (path === '/settings/features') return [200, settings]
  if (path === '/settings/retention' && request.method === 'GET')
    return ['ADMIN', 'SUPER_ADMIN'].includes(user.role)
      ? [200, { periods: { anonymizeAfterDays: 1095, deleteAnonymizedAfterDays: null, attachmentDays: 365, auditSecurityDays: 365, auditBusinessDays: 1825, autoEraseInactiveAfterDays: null }, pending: {}, minimums: { anonymizeAfterDays: 365, deleteAnonymizedAfterDays: 366, attachmentDays: 30, auditSecurityDays: 365, auditBusinessDays: 365, autoEraseInactiveAfterDays: 365 }, fixed: { mfaChallengeDays: 1, refreshTokenDays: 7, sessionDays: 30, notificationDays: 180, auditIpDays: 90 }, shorteningDelayDays: 7, lastRunAt: null, updatedAt: null }]
      : [403, { message: 'Forbidden' }]
  if (path === '/privacy/erasure-blocked') return ['ADMIN', 'SUPER_ADMIN'].includes(user.role) ? [200, []] : [403, { message: 'Forbidden' }]
  if (path === '/settings' && request.method === 'GET') return ['ADMIN', 'SUPER_ADMIN'].includes(user.role) ? [200, settings] : [403, { message: 'Forbidden' }]
  if (path === '/settings' && request.method === 'PUT') {
    const technical = ['aiDraftAssistance', 'aiVoiceDictation', 'aiRoutingSuggestions', 'aiKnowledgeSuggestions', 'helpSearchMode', 'helpSearchHourlyLimit', 'helpSearchDailyLimit', 'notificationEmailDelaySeconds', 'backupEnabled', 'backupTimeMinute']
    if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role) || (user.role === 'ADMIN' && technical.some(k => k in body))) return [403, { message: 'Forbidden' }]
    Object.assign(settings, body)
    return [200, settings]
  }
  if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role))
    return [403, { message: 'Forbidden' }]
  if (request.method !== 'GET') {
    mutations.push({ path, body, method: request.method })
    if (refinementFailure) {
      const message = refinementFailure
      refinementFailure = undefined
      return [409, { message }]
    }
    if (rejectMutation) {
      rejectMutation = false
      return [
        failureCode,
        {
          message:
            failureCode === 409
              ? 'Data changed concurrently; reload before retrying'
              : 'Record unavailable or forbidden',
        },
      ]
    }
  }
  if (path === '/ticket-configuration/routing') {
    if (user.role !== 'SUPER_ADMIN') return [403, { message: 'Forbidden' }]
    if (request.method === 'GET') return [200, routingConfiguration]
    if (request.method === 'PATCH') {
      Object.assign(routingConfiguration, body)
      return [200, { enabled: routingConfiguration.enabled, strategy: routingConfiguration.strategy }]
    }
  }
  const categorySpecialties = path.match(
    /^\/ticket-configuration\/routing\/categories\/(\d+)\/specialties$/,
  )
  if (categorySpecialties) {
    if (user.role !== 'SUPER_ADMIN') return [403, { message: 'Forbidden' }]
    const category = routingConfiguration.categories.find(
      (item) => item.id === Number(categorySpecialties[1]),
    )
    if (category.archivedAt)
      return [409, { message: 'Reactivate the category before changing its specialty mappings' }]
    const retained = category.specialties.filter((item) => item.archivedAt)
    category.specialties = [
      ...retained,
      ...body.specialtyIds.map((id) =>
        routingConfiguration.specialties.find((item) => item.id === id),
      ),
    ]
    return [200, { message: 'Category specialty mappings updated' }]
  }
  const config = path.match(/^\/ticket-configuration\/(categories|tags)(?:\/(\d+)(?:\/(archive|reactivate))?)?$/)
  if (config) {
    const [, kind, id, operation] = config
    const rows = configuration[kind]
    if (request.method === 'GET') return [200, rows]
    if (!id) { const record = { id: rows.length + 1, name: body.name, archivedAt: null }; rows.push(record); return [201, record] }
    const record = rows.find(item => item.id === Number(id))
    if (operation) record.archivedAt = operation === 'archive' ? new Date().toISOString() : null
    else record.name = body.name
    return [operation ? 201 : 200, record]
  }
  const specialty = path.match(/^\/organization\/(agents|teams)\/(\d+)\/specialties(?:\/(\d+))?$/)
  if (specialty) {
    const key = `${specialty[1]}/${specialty[2]}`
    const links = specialtyLinks.get(key) ?? []
    if (request.method === 'GET') return [200, links.map(id => catalogs.specialties.find(item => item.id === id))]
    specialtyLinks.set(key, request.method === 'DELETE' ? links.filter(id => id !== Number(specialty[3])) : [...links, Number(specialty[3])])
    return [request.method === 'DELETE' ? 200 : 201, { message: 'Updated' }]
  }
  if (path === '/admin/overview' && request.method === 'GET')
    return [200, {
      checkedAt: new Date().toISOString(),
      approvals: {
        waiting: adminApprovals.length,
        oldestRequestedAt: adminApprovals.length ? new Date(Date.now() - 3 * 86400000).toISOString() : null,
        stuck: adminApprovals.length ? 1 : 0,
        waitingForRequester: adminApprovals.length ? 1 : 0,
      },
      lineManagers: { inactive: 0, none: 2 },
      accounts: { notActivated: 1, failedInvitations: 1 },
      mfa: { notSetUp: 0, locked: 0 },
      teamsWithoutManager: 0,
      unroutableCategories: [{ id: 9, name: 'Facilities' }],
      announcement: null,
      recentChanges: [{ id: 1, createdAt: new Date().toISOString(), action: 'team.created', entityType: 'Team', entityId: '4', entityLabel: 'Regional support', actorName: 'Admin user' }],
      system: user.role === 'SUPER_ADMIN'
        ? { workersNeedingAttention: [], failedEmails: 2, backup: { alert: false, enabled: true, lastSuccessAt: new Date().toISOString() }, mail: { configured: true, reachable: true } }
        : null,
    }]
  if (path === '/admin/approvals' && request.method === 'GET')
    return [200, { items: adminApprovals, hasMore: false, nextCursor: null }]
  const adminApproval = /^\/admin\/approvals\/(\d+)\/(skip|approve-on-behalf)$/.exec(path)
  if (adminApproval) {
    const index = adminApprovals.findIndex((item) => item.ticketId === Number(adminApproval[1]))
    if (adminApprovals[index].blocked) return [403, { message: "You can't approve or skip approval on your own request." }]
    adminApprovalActions.push({ ticketId: Number(adminApproval[1]), action: adminApproval[2], ...body })
    adminApprovals.splice(index, 1)
    return [201, { decided: true }]
  }
  const transfer = /^\/users\/(\d+)\/transfer-ownership$/.exec(path)
  if (transfer) {
    if (user.role !== 'SUPER_ADMIN') return [403, { message: 'Forbidden' }]
    ownershipTransfers.push({ id: Number(transfer[1]), ...body })
    return [200, { message: 'Done' }]
  }
  if (path === '/users') {
    const pageUrl = new URL(url)
    if (directoryPageSize) pageUrl.searchParams.set('limit', String(directoryPageSize))
    return [200, pageFixture(accounts, pageUrl, false)]
  }
  if (path === '/auth/accounts') {
    assert(body.role !== 'SUPER_ADMIN')
    assert(user.role === 'SUPER_ADMIN' || body.role !== 'ADMIN')
    if (accounts.some(a => a.email.toLowerCase() === body.email.trim().toLowerCase())) return [409, { message: 'User with this email already exists' }]
    const created = {
      id: Math.max(0, ...accounts.map(a => a.id)) + 1,
      ...body,
      status: 'ACTIVE',
      region: null,
      department: null,
    }
    assert(!('password' in body))
    created.activatedAt = null
    if (!creationMailFailure) sendSecurityMail(created, 'activation')
    accounts.push(created)
    return [201, { user: created, delivery: creationMailFailure ? 'FAILED' : 'SENT' }]
  }
  const roleChange = path.match(/^\/users\/(\d+)\/role$/)
  if (roleChange) {
    const account = accounts.find(a => a.id === Number(roleChange[1]))
    assert(account.role !== 'SUPER_ADMIN' && body.role !== 'SUPER_ADMIN')
    assert(user.role === 'SUPER_ADMIN' || (account.role !== 'ADMIN' && body.role !== 'ADMIN'))
    const managerlessTeams = teams.filter(t => t.managerId === account.id && t.scope === 'REGION' && !t.archivedAt).map(({id,name}) => ({id,name}))
    for (const team of teams) {
      if (team.managerId === account.id) team.managerId = null
      if (team.teamLeadId === account.id) team.teamLeadId = null
      if (account.role === 'AGENT') team.memberIds = team.memberIds.filter(id => id !== account.id)
    }
    account.role = body.role
    return [200, {id:account.id, role:account.role, changed:true, managerlessTeams}]
  }
  const lifecycle = path.match(/^\/users\/(\d+)\/status$/)
  const metadata = path.match(/^\/users\/(\d+)$/)
  if (metadata) {
    assert.equal(request.method, 'PATCH')
    assert(Object.keys(body).every(key => ['displayName', 'jobTitle', 'phoneNumber', 'regionId', 'departmentId'].includes(key)))
    const account = accounts.find(a => a.id === Number(metadata[1]))
    for (const field of ['displayName', 'jobTitle']) if (body[field] !== undefined) account[field] = body[field]
    if (body.displayName !== undefined) account.displayName = body.displayName
    if (body.phoneNumber !== undefined) account.phoneNumber = body.phoneNumber
    for (const [field, catalog] of [['region', 'regions'], ['department', 'departments']]) {
      if (body[`${field}Id`] !== undefined) account[field] = body[`${field}Id`] === null ? null : catalogs[catalog].find(r => r.id === body[`${field}Id`])
    }
    return [200, account]
  }
  if (lifecycle) {
    const account = accounts.find((a) => a.id === Number(lifecycle[1]))
    assert(account.role !== 'SUPER_ADMIN')
    assert(user.role === 'SUPER_ADMIN' || account.role !== 'ADMIN')
    const managerlessTeams = teams.filter(t => t.managerId === account.id && t.scope === 'REGION' && !t.archivedAt).map(({id,name}) => ({id,name}))
    account.status = body.status
    if (body.status === 'INACTIVE') {
      for (const team of teams) {
        if (team.teamLeadId === account.id) team.teamLeadId = null
        if (team.managerId === account.id) team.managerId = null
      }
    }
    return [200, { id: account.id, status: account.status, managerlessTeams }]
  }
  const coverage = path.match(/^\/organization\/teams\/(\d+)\/coverage$/)
  if (coverage) {
    assert.equal(request.method, 'PATCH')
    const team = teams.find(t => t.id === Number(coverage[1]))
    assert(body.scope === 'GLOBAL' ? !('regionId' in body) : catalogs.regions.some(r => r.id === body.regionId && !r.archivedAt))
    team.scope = body.scope
    team.regionId = body.regionId ?? null
    return [200, { id: team.id, name: team.name, scope: team.scope, regionId: team.regionId, archivedAt: team.archivedAt ?? null }]
  }
  const maintenance = path.match(/^\/organization\/(regions|departments|specialties|teams)\/(\d+)(?:\/(archive|reactivate))?$/)
  if (maintenance) {
    const [ , catalog, id, operation ] = maintenance
    const item = (catalog === 'teams' ? teams : catalogs[catalog]).find(r => r.id === Number(id))
    if (!item) return [404, { message: 'Record unavailable' }]
    if (operation === 'archive' && catalog === 'regions' && teams.some(t => t.regionId === item.id && !t.archivedAt))
      return [409, { message: "Archive the region's active teams first." }]
    if (!operation) { assert.equal(request.method, 'PATCH'); item.name = body.name.trim() }
    else {
      item.archivedAt = operation === 'archive' ? new Date().toISOString() : null
      if (catalog === 'teams' && operation === 'archive') { item.teamLeadId = null; item.managerId = null }
    }
    return [operation ? 201 : 200, { id: item.id, name: item.name, archivedAt: item.archivedAt ?? null }]
  }
  const lookup = path.match(/^\/organization\/teams\/(\d+)\/(people|members)$/)
  if (lookup && request.method === 'GET') {
    const team = teams.find(t => t.id === Number(lookup[1]))
    if (!team) return [404, { message: 'Team not found' }]
    if (lookup[2] === 'members') {
      const specialtyIds = new Set((url.searchParams.get('specialtyIds') ?? '').split(',').filter(Boolean))
      const regionIds = new Set((url.searchParams.get('regionIds') ?? '').split(',').filter(Boolean))
      const departmentIds = new Set((url.searchParams.get('departmentIds') ?? '').split(',').filter(Boolean))
      const rows = team.memberIds.map(id => {
        const account = accounts.find(a => a.id === id)
        const specialties = (specialtyLinks.get(`agents/${id}`) ?? [])
          .map(specialtyId => catalogs.specialties.find(specialty => specialty.id === specialtyId))
          .filter(Boolean)
          .map(specialty => ({ specialty }))
        return { ...account, specialties }
      }).filter(account =>
        (!specialtyIds.size || account.specialties.some(({ specialty }) => specialtyIds.has(String(specialty.id)))) &&
        (!regionIds.size || regionIds.has(String(account.region?.id))) &&
        (!departmentIds.size || departmentIds.has(String(account.department?.id))),
      )
      return [200, pageFixture(rows, url, false)]
    }
    const purpose = url.searchParams.get('purpose'), search = (url.searchParams.get('search') ?? '').toLowerCase()
    const departmentIds = new Set((url.searchParams.get('departmentIds') ?? '').split(',').filter(Boolean))
    return [200, pageFixture(accounts.filter(a => a.status === 'ACTIVE' && a.activatedAt && a.displayName.toLowerCase().includes(search) && (purpose !== 'member' || !departmentIds.size || departmentIds.has(String(a.department?.id))) && (purpose === 'manager' ? a.role === 'MANAGER' : a.role === 'AGENT' && (purpose === 'member' ? !team.memberIds.includes(a.id) : team.memberIds.includes(a.id) && !teams.some(t => t.id !== team.id && t.teamLeadId === a.id)))).map(({id, displayName, department}) => ({id, displayName, department: department ? {id: department.id, name: department.name} : null})), url, false)]
  }
  if (path === '/organization/teams') {
    if (request.method === 'GET') return [200, teams.map(viewTeam)]
    assert(body.scope === 'GLOBAL' ? !('regionId' in body) : body.regionId > 0)
    const t = {
      id: teams.length + 1,
      name: body.name,
      scope: body.scope,
      regionId: body.regionId ?? null,
      teamLeadId: null,
      managerId: null,
      memberIds: [],
    }
    teams.push(t)
    return [201, t]
  }
  const catalog = path.match(
    /^\/organization\/(regions|departments|specialties)$/,
  )
  if (catalog) {
    if (request.method === 'GET') return [200, catalogs[catalog[1]]]
    const item = { id: catalogs[catalog[1]].length + 1, name: body.name }
    catalogs[catalog[1]].push(item)
    return [201, item]
  }
  const assignment = path.match(
    /^\/organization\/teams\/(\d+)\/(members|lead|manager)(?:\/(\d+))?$/,
  )
  if (assignment) {
    const t = teams.find((t) => t.id === Number(assignment[1])),
      id = Number(assignment[3])
    assert(t)
    if (request.method === 'DELETE') {
      if (assignment[2] === 'members') {
        assert.notEqual(t.teamLeadId, id)
        t.memberIds = t.memberIds.filter((member) => member !== id)
      } else if (assignment[2] === 'lead') t.teamLeadId = null
      else t.managerId = null
      return [200, { message: 'Removed' }]
    }
    const account = accounts.find((a) => a.id === id)
    assert.equal(account.status, 'ACTIVE')
    assert.equal(
      account.role,
      assignment[2] === 'manager' ? 'MANAGER' : 'AGENT',
    )
    if (assignment[2] === 'members') {
      assert(!t.memberIds.includes(id))
      t.memberIds.push(id)
    } else if (assignment[2] === 'lead') {
      assert(t.memberIds.includes(id))
      assert(
        !teams.some((other) => other.id !== t.id && other.teamLeadId === id),
      )
      t.teamLeadId = id
    } else {
      assert.equal(t.managerId, null)
      t.managerId = id
    }
    return [201, {}]
  }
  return [404, { message: 'Unknown endpoint' }]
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
    `(() => { const el = [...document.querySelectorAll('button,a')].find(el => el.textContent.trim() === ${JSON.stringify(text)} && !el.disabled); if (!el) throw Error('Missing or disabled: ' + ${JSON.stringify(text)}); const popover=el.closest('[popover]'); if(popover && !popover.matches(':popover-open')) popover.previousElementSibling.click(); el.click(); })()`,
  )
  await delay(70)
}
async function fill(selector, value) {
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), `input ready: ${selector}`)
  if (value && selector === '.people-picker') {
    const candidate = `.people-picker input[value="${value}"]`
    await until(() => evaluate(`!!document.querySelector(${JSON.stringify(candidate)})`), 'eligible candidate')
    await evaluate(`document.querySelector(${JSON.stringify(candidate)}).click()`)
    return
  }
  await evaluate(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set; if (!setter) throw Error('Element has no value setter: ' + ${JSON.stringify(selector)}); setter.call(el, ${JSON.stringify(value)}); const EventConstructor = el.ownerDocument.defaultView.Event; el.dispatchEvent(new EventConstructor('input', { bubbles: true })); el.dispatchEvent(new EventConstructor('change', { bubbles: true })); })()`,
  )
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
    if (data.method === 'Page.javascriptDialogOpening')
      void send('Page.handleJavaScriptDialog', { accept: true })
    if (data.method === 'Fetch.requestPaused') {
      const { requestId, request } = data.params
      let delayedDirectoryRequest = false
      try {
        if (request.url.startsWith('http://127.0.0.1:3000/assets/')) {
          await delay(900)
          await send('Fetch.continueRequest', { requestId })
          return
        }
        if (securityNetworkFailure && request.method === 'POST' && /\/auth\/(activate|reset-password|forgot-password|resend-activation)$/.test(new URL(request.url).pathname)) {
          securityNetworkFailure = false
          await send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' })
          return
        }
        if (setupDelay && request.method === 'POST' && new URL(request.url).pathname === '/auth/setup') {
          const wait = setupDelay; setupDelay = 0; await delay(wait)
        }
        if (catalogDelay && /\/organization\/(regions|departments)$/.test(new URL(request.url).pathname)) await delay(catalogDelay)
        if (securityDelay && request.method === 'POST' && /\/auth\/(activate|reset-password)$/.test(new URL(request.url).pathname)) {
          const wait = securityDelay; securityDelay = 0; await delay(wait)
        }
        const [status, body] =
          request.method === 'OPTIONS'
            ? [200, {}]
            : (await liveNotifications.respond(request)) ?? response(request)
        if (directoryDelay && request.method === 'GET' && new URL(request.url).pathname === '/users') {
          delayedDirectoryRequest = true
          const wait = directoryDelay
          directoryDelay = 0
          await delay(wait)
        }
        await send('Fetch.fulfillRequest', {
          requestId,
          responseCode: status,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json' },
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
        if ((delayedDirectoryRequest || request.url.includes('/socket.io/')) && String(error).includes('Invalid InterceptionId')) return
        browserErrors.push(String(error))
        await send('Fetch.failRequest', { requestId, errorReason: 'Failed' })
      }
    }
  })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Fetch.enable', {
    patterns: [{ urlPattern: 'http://localhost:8000/*' }, ...(process.argv.includes('--loading-feedback') ? [{ urlPattern: 'http://127.0.0.1:3000/assets/UsersPage-*.js' }] : [])],
  })
  if (process.argv.includes('--visual-stabilization')) {
    teams.push({ id: 1, name: 'Regional help', scope: 'REGION', regionId: 1, managerId: null, teamLeadId: 4, memberIds: [4] })
    configuration.categories.push({ id: 1, name: 'Network', archivedAt: null })
    await administrationVisual({ send, evaluate, navigate, waitText, click, fill, browserErrors, setUser: role => { user = { ...user, role } } })
  } else if (process.argv.includes('--loading-feedback')) {
    await loadingFeedbackChecks({ send, navigate, click, fill, evaluate, waitText, until, requests,
      delayList: () => { directoryDelay = 1800 },
      failMutation: () => { rejectMutation = true; failureCode = 400 },
      failMail: () => { creationMailFailure = true },
      failLoad: value => { failure = value },
    })
    assert.deepEqual(browserErrors, [])
  } else if (process.argv.includes('--shell-profile')) {
    await shellProfileChecks({ send, navigate, evaluate, click, waitText, until,
      setUser: value => { user = { ...user, ...value } },
      setSession: value => { securitySession = value },
    })
    assert.deepEqual(browserErrors, [])
    console.log('PASS: shell/profile mode has no runtime/console errors')
  } else if (process.argv.includes('--administration-refinement')) {
    await administrationRefinementChecks({ teams, navigate, click, fill, evaluate, waitText, until, send,
      failNext: message => { refinementFailure = message },
    })
    assert.deepEqual(browserErrors, [])
  } else if (process.argv.includes('--lifecycle-ux')) {
    await lifecycleUxChecks({ accounts, catalogs, specialtyLinks, navigate, click, fill, evaluate, waitText, until, send, requests })
    assert.deepEqual(browserErrors, [])
  } else if (process.argv.includes('--phone')) {
    await phoneBrowserChecks({ navigate, waitText, evaluate, fill, send, until })
    assert.deepEqual(browserErrors, [])
  } else if (process.argv.includes('--account-security')) {
    securitySession = false
    const pendingFixture = accounts.find(a => a.id !== accounts.find(item => item.role === 'ADMIN').id)
    pendingFixture.activatedAt = null
    await accountSecurityChecks({ accounts, requests, sendSecurityMail, navigate, click, fill, evaluate, waitText, until, send,
      failNext: value => { publicSecurityFailure = value },
      delayNext: () => { securityDelay = 700 },
      failNetwork: () => { securityNetworkFailure = true },
      hasSession: () => securitySession,
    })
    assert.deepEqual(browserErrors, [])
    console.log('PASS: focused account-security browser checks; no runtime/console errors')
  } else if (directoryMode) {
    const root = accounts.find(a => a.role === 'SUPER_ADMIN')
    root.activatedAt = new Date().toISOString()
    accounts.splice(0, accounts.length, root)
    securityPasswords.set(root.email, 'ChosenPassword123!')
    securitySession = false
    await accountDirectoryChecks({ accounts, root, securityMail, requests, navigate, click, fill, evaluate, waitText, until, send,
      setPageSize: value => { directoryPageSize = value },
      delayNextList: () => { directoryDelay = 900 },
      failMail: (value = true) => { creationMailFailure = value },
    })
    assert.equal(browserErrors.length, 0, JSON.stringify(browserErrors))
  } else if (bootstrapMode) {
    securitySession = false
    await setupPolishChecks({ navigate, click, fill, evaluate, waitText, until, send, requests, securityMail,
      delayNext: () => { setupDelay = 700 },
      failNext: value => { setupFailure = value },
      failDelivery: () => { setupDeliveryFailed = true },
      getSetupChecks: () => setupChecks,
    })
    await navigate('/login')
    await waitText('Create the root administrator.')
    await navigate(`/activate#token=${securityMail.at(-1).token}`)
    await waitText('Activate account')
    assert.equal(await evaluate('location.hash'), '')
    await fill('label:nth-child(1) input', 'ChosenPassword123!')
    await fill('label:nth-child(2) input', 'ChosenPassword123!')
    await click('Save password')
    await waitText('Your account is verified')
    assert.equal(securitySession, false)
    await click('Sign in')
    await waitText('Welcome back')
    await waitText('Forgot password?')
    await navigate('/setup')
    await waitText('Initial setup is complete')
    await click('Return to sign in')
    await waitText('Welcome back')
    await fill('input[name="email"]', 'corrected@example.test')
    await fill('input[name="password"]', 'ChosenPassword123!')
    await click('Sign in')
    await waitText("Manage your service desk's people and configuration.")
    assert.deepEqual(browserErrors, [])
    console.log('PASS: bootstrap redirect, no loop, pending recovery, activation password ownership, no auto-login and completed setup/login')
    process.exitCode = 0
  } else {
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
    )
  const action = async (text) => {
    await until(
      () =>
        evaluate(
          `[...document.querySelectorAll('button')].some(el=>el.textContent.trim()===${JSON.stringify(text)}&&!el.disabled)`,
        ),
      text,
    )
    await click(text)
    await until(() => evaluate('!!document.querySelector("dialog")'), 'dialog')
  }
  const confirm = async () => {
    await click('Confirm')
    await until(
      () => evaluate('!document.querySelector("dialog")'),
      'mutation finished',
    )
  }
  const rowClick = async (id, text) => {
    await until(
      () => evaluate(`!!document.querySelector('[data-account-id="${id}"]')`),
      'account refreshed',
    )
    await evaluate(
      `(() => {const el=[...document.querySelector('[data-account-id="${id}"]').querySelectorAll('button')].find(el=>el.textContent===${JSON.stringify(text)});if(!el)throw Error('Missing account action');el.click()})()`,
    )
    await until(
      () => evaluate('!!document.querySelector("dialog")'),
      'account dialog',
    )
  }
  const createUser = async (role, prefix) => {
    await action('Create account')
    assert(!/Username/i.test(await evaluate('document.querySelector("dialog").innerText')))
    await fill(
      '[aria-label="Account display name"]',
      `${prefix}-${role.toLowerCase()}`,
    )
    await fill(
      '[aria-label="Account email"]',
      `${prefix}-${role.toLowerCase()}@test.invalid`,
    )
    assert.equal(await evaluate(`!!document.querySelector('[aria-label="Account password"]')`), false)
    await fill('[aria-label="Account display name"]', `${prefix}-${role.toLowerCase()}`)
    await fill('[aria-label="Account job title"]', 'Analyst')
    await fill('[aria-label="Account role"]', role)
    await confirm()
    await waitText(`${prefix}-${role.toLowerCase()}`)
  }
  if (process.argv.includes('--manual-polish')) {
    await manualPolish({ send, evaluate, navigate, waitText, click, fill, until, requests, mutations, accounts, browserErrors,
      delayList: () => { directoryDelay = 900 }, delayCatalog: value => { catalogDelay = value },
      failMailAction: () => { securityActionFailure = true }, setIdentity: value => { user = { ...user, displayName: value } },
    })
  } else if (process.argv.includes('--ui-polish')) {
    teams.push({id:1,name:'Regional help',scope:'REGION',regionId:1,managerId:null,teamLeadId:4,memberIds:[4]})
    configuration.categories.push({id:1,name:'Network',archivedAt:null})
    configuration.tags.push({id:1,name:'VPN',archivedAt:null})
    await administrationPolish({ send, evaluate, navigate, waitText, click, fill, requests, browserErrors })
  } else if (process.argv.includes('--identity-lifecycle')) {
    for (const role of ['EMPLOYEE','AGENT','MANAGER','ADMIN','SUPER_ADMIN']) {
      user = {...user, role}
      await navigate('/tickets'); await waitText('Own support request'); await waitText('My Requests')
      const links = await evaluate(`[...document.querySelectorAll('aside a')].map(a=>a.getAttribute('href'))`)
      assert(links.includes('/tickets'))
      assert.equal(links.some(l=>l?.startsWith('/work')), ['AGENT','MANAGER'].includes(role))
      assert.equal(links.includes('/admin'), ['ADMIN','SUPER_ADMIN'].includes(role))
      await navigate('/tickets/42'); await waitText('Cancel ticket'); await waitText('Conversation')
      await absent('Internal notes'); await absent('Assign team'); await absent('Create subtask')
      await navigate('/tickets/new'); await waitText('New request')
    }
    user = {...user,role:'ADMIN'}
    await navigate('/admin/accounts'); await waitText('Employee Eve')
    await createUser('EMPLOYEE', 'identity')
    assert.equal(mutations.at(-1).body.displayName, 'identity-employee')
    assert.equal(mutations.at(-1).body.jobTitle, 'Analyst')
    await rowClick(3,'Edit account'); await until(()=>evaluate(`!!document.querySelector('[aria-label="Home Region"]')`),'metadata choices')
    await fill('[aria-label="Account display name"]','Eve Example'); await fill('[aria-label="Account job title"]','Director'); await confirm(); await waitText('Eve Example')
    await rowClick(3,'Change role'); await waitText('Resend activation')
    assert.deepEqual(await evaluate(`[...document.querySelector('[aria-label="New role"]').options].map(o=>o.value).filter(Boolean)`), ['MANAGER','AGENT'])
    await fill('[aria-label="New role"]','AGENT'); await confirm()
    specialtyLinks.set('agents/4',[1])
    await rowClick(4,'Change role'); await waitText('Team Lead and Team memberships will be removed')
    await fill('[aria-label="New role"]','EMPLOYEE'); await confirm()
    await evaluate(`{const b=[...document.querySelector('[data-account-id="4"]').querySelectorAll('button')].find(b=>b.textContent.trim()==='Manage specialties');b.click()}`)
    await waitText('Networking')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Add specialty').disabled`))
    await action('Remove specialty'); await confirm(); await waitText('No specialties linked')
    teams.push({id:1,name:'Regional help',scope:'REGION',regionId:1,managerId:6,teamLeadId:null,memberIds:[]},{id:2,name:'Global help',scope:'GLOBAL',regionId:null,managerId:6,teamLeadId:null,memberIds:[]})
    await rowClick(6,'Change role'); await waitText('operational tickets return to intake')
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    await fill('[aria-label="New role"]','AGENT'); await confirm(); await waitText('These active regional Teams now require a Manager')
    await evaluate(`[...document.querySelectorAll('a')].find(a=>a.textContent==='Review Teams').click()`)
    await waitText('Regional help'); await absent('Global help'); await waitText('Active regional Teams requiring a Manager')
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    await navigate('/tickets'); await waitText('Own support request')
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    accounts.find(a=>a.id===6).role = 'MANAGER'; teams[0].managerId = 6
    await navigate('/admin/accounts'); await waitText('Manager Sara')
    await rowClick(6,'Deactivate'); await confirm(); await waitText('These active regional Teams now require a Manager')
    assert.equal(teams[0].managerId, null)
    user = {...user,role:'SUPER_ADMIN'}
    await navigate('/admin/accounts'); await waitText('Eve Example')
    await rowClick(3,'Change role')
    assert((await evaluate(`[...document.querySelector('[aria-label="New role"]').options].map(o=>o.value)`)).includes('ADMIN'))
    await fill('[aria-label="New role"]','ADMIN'); await confirm()
    assert.equal(accounts.find(a=>a.id===3).role,'ADMIN')
    console.log('PASS: all-role My Requests, Admin support isolation, Work/Admin navigation, identity metadata, role matrix/warnings, pending guidance, retained specialties, managerless Team filter, mobile')
  } else if (process.argv.includes('--account-metadata')) {
    for (const catalog of ['regions', 'departments']) {
      catalogs[catalog][0].archivedAt = new Date().toISOString()
      catalogs[catalog].push({ id: 2, name: `Active ${catalog}` }, { id: 3, name: `Other archived ${catalog}`, archivedAt: new Date().toISOString() })
    }
    accounts[2].region = catalogs.regions[0]; accounts[2].department = catalogs.departments[0]
    await navigate('/admin/accounts')
    await waitText('Beirut (ARCHIVED)')
    for (const id of [1, 2]) assert.equal(await evaluate(`[...document.querySelector('[data-account-id="${id}"]').querySelectorAll('button')].some(b=>b.textContent==='Edit account')`), false)
    for (const id of [3,4,5,6,7]) assert.equal(await evaluate(`[...document.querySelector('[data-account-id="${id}"]').querySelectorAll('button')].some(b=>b.textContent==='Edit account')`), true)
    catalogDelay = 600
    await rowClick(3, 'Edit account')
    await waitText('Loading home organization choices...')
    assert(await evaluate(`document.querySelector('dialog button[type=submit]').disabled`))
    catalogDelay = 0
    await until(() => evaluate(`!!document.querySelector('[aria-label="Home Region"]')`), 'home choices loaded')
    assert.equal(await evaluate(`!!document.querySelector('dialog input[type=email], dialog [aria-label="Account email"], dialog [aria-label="Account role"]')`), false)
    for (const field of ['Home Region', 'Home Department']) {
      assert.equal(await evaluate(`document.querySelector('[aria-label="${field}"]').value`), '1')
      assert.deepEqual(await evaluate(`[...document.querySelector('[aria-label="${field}"]').options].map(o=>o.value)`), ['', '1', '2'])
    }
    assert(!/Username/i.test(await evaluate('document.querySelector("dialog").innerText')))
    await fill('[aria-label="Account display name"]', '  renamed.employee  ')
    await fill('[aria-label="Account phone"]', '+96170123456')
    const before = mutations.length
    await evaluate(`(() => {const f=document.querySelector('dialog form'); f.requestSubmit(); f.requestSubmit()})()`)
    await until(() => evaluate('!document.querySelector("dialog")'), 'saved')
    assert.equal(mutations.length, before + 1)
    assert.deepEqual(mutations.at(-1).body, {displayName: 'renamed.employee', phoneNumber: '+96170123456'})
    await waitText('renamed.employee'); await waitText('Beirut (ARCHIVED)')
    await rowClick(3, 'Edit account'); await until(() => evaluate(`!!document.querySelector('[aria-label="Home Region"]')`), 'home choices loaded')
    await fill('[aria-label="Home Region"]', '2'); await fill('[aria-label="Home Department"]', '2'); await confirm()
    await waitText('Active regions')
    await rowClick(3, 'Edit account'); await until(() => evaluate(`!!document.querySelector('[aria-label="Home Region"]')`), 'home choices loaded')
    for (const field of ['Home Region', 'Home Department']) assert.deepEqual(await evaluate(`[...document.querySelector('[aria-label="${field}"]').options].map(o=>o.value)`), ['', '2'])
    await fill('[aria-label="Account phone"]', '')
    await fill('[aria-label="Home Region"]', ''); await fill('[aria-label="Home Department"]', ''); await confirm()
    assert.deepEqual(mutations.at(-1).body, {phoneNumber: null, regionId: null, departmentId: null})
    await rowClick(3, 'Edit account'); await until(() => evaluate(`!!document.querySelector('[aria-label="Home Region"]')`), 'home choices loaded')
    await fill('[aria-label="Account display name"]', accounts[3].displayName)
    await confirm()
    assert.equal(accounts.find(a => a.id === 3).displayName, accounts[3].displayName)
    for (const code of [400,404,409]) {
      await rowClick(3, 'Edit account'); await until(() => evaluate(`!!document.querySelector('[aria-label="Home Region"]')`), 'home choices loaded')
      await fill('[aria-label="Account phone"]', '+96170123457')
      failureCode = code; rejectMutation = true
      await click('Confirm'); await until(() => evaluate('!!document.querySelector("[role=alert]")'), 'metadata error')
      await click(code === 400 ? 'Cancel' : 'Reload administration')
    }
    await send('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true})
    failure = true
    await rowClick(7, 'Edit account')
    await waitText('Administration temporarily unavailable')
    assert(await evaluate(`document.querySelector('dialog button[type=submit]').disabled`))
    failure = false
    await click('Try again')
    await until(() => evaluate(`!!document.querySelector('[aria-label="Home Region"]')`), 'home choices loaded')
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    await fill('[aria-label="Account phone"]', '+96170123458'); await confirm()
    user = {...user, role:'SUPER_ADMIN'}
    await navigate('/admin/accounts'); await waitText('Admin user')
    await rowClick(1, 'Edit account'); await until(() => evaluate(`!!document.querySelector('[aria-label="Home Region"]')`), 'home choices loaded'); await click('Cancel')
    assert.deepEqual(browserErrors, [])
    console.log('PASS: focused account metadata authority, fields/clearing, archived retention, active choices, immutable email/role, duplicate submission, 400/404/409 and mobile')
  } else if (process.argv.includes('--team-coverage')) {
    catalogs.regions.push({id: 2, name: 'Tripoli'}, {id: 3, name: 'Archived region', archivedAt: new Date().toISOString()})
    teams.push({id: 1, name: 'Network', scope: 'REGION', regionId: 1, teamLeadId: 4, managerId: 5, memberIds: [4]})
    await navigate('/admin/organization/teams/1')
    await waitText('REGION - Beirut')
    await action('Change coverage')
    await waitText('Existing ticket assignments, memberships, responsibilities, specialties and history are preserved.')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Team region"]').options.length`), 3)
    await fill('[aria-label="Team region"]', '2')
    await confirm()
    await waitText('REGION - Tripoli')
    await action('Change coverage')
    await fill('[aria-label="Team coverage"]', 'GLOBAL')
    assert.equal(await evaluate(`!!document.querySelector('[aria-label="Team region"]')`), false)
    await waitText('GLOBAL Teams may be selected by any responsible Manager')
    await fill('[aria-label="Team coverage"]', 'REGION')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Team region"]').value`), '')
    await fill('[aria-label="Team coverage"]', 'GLOBAL')
    const before = mutations.length
    await evaluate(`(() => {const f = document.querySelector('dialog form'); f.requestSubmit(); f.requestSubmit()})()`)
    await until(() => evaluate('!document.querySelector("dialog")'), 'saved')
    assert.equal(mutations.length, before + 1)
    await waitText('GLOBAL - all regions')
    assert.equal(teams[0].regionId, null)
    for (const code of [400,404,409]) {
      await action('Change coverage')
      failureCode = code; rejectMutation = true
      await click('Confirm')
      await until(() => evaluate('!!document.querySelector("[role=alert]")'), 'coverage error')
      rejectMutation = false
      await click(code === 400 ? 'Cancel' : 'Reload administration')
      await waitText('GLOBAL - all regions')
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    await action('Change coverage')
    await fill('[aria-label="Team coverage"]', 'REGION')
    await waitText('REGION Teams may be selected for future routing only by their organizational TeamManager.')
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    await fill('[aria-label="Team region"]', '1')
    await confirm()
    await waitText('REGION - Beirut')
    assert.deepEqual(teams[0].memberIds, [4]); assert.equal(teams[0].teamLeadId, 4); assert.equal(teams[0].managerId, 5)
    teams[0].archivedAt = new Date().toISOString(); catalogs.regions[0].archivedAt = new Date().toISOString()
    await revalidatePage(evaluate); await waitText('Archived')
    await action('Change coverage')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Team region"]').value`), '')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Team region"]').options.length`), 2)
    await fill('[aria-label="Team coverage"]', 'GLOBAL'); await confirm()
    await waitText('GLOBAL - all regions'); await waitText('Archived')
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    assert.deepEqual(browserErrors, [])
    console.log('PASS: focused Team coverage transitions, active destinations, confirmation, duplicate submit, 400/404/409, archived Team and mobile')
  } else if (process.argv.includes('--ticket-configuration')) {
    await navigate('/admin/ticket-configuration')
    await waitText('No categories yet')
    await waitText('No tags yet')
    for (const kind of ['category', 'tag']) {
      await action(`Create ${kind}`)
      await fill('[aria-label="Configuration name"]', `  Test ${kind}  `)
      const before = mutations.length
      await evaluate(`(() => { const form = document.querySelector('dialog form'); form.requestSubmit(); form.requestSubmit(); })()`)
      await until(() => evaluate('!document.querySelector("dialog")'), 'saved')
      assert.equal(mutations.length, before + 1)
      await waitText(`Test ${kind}`)
      const rowAction = async (name, button) => {
        await evaluate(`(() => {const row=[...document.querySelectorAll('.admin-row')].find(el => el.textContent.includes(${JSON.stringify(name)})); [...row.querySelectorAll('button')].find(el => el.textContent === ${JSON.stringify(button)}).click()})()`)
        await until(() => evaluate('!!document.querySelector("dialog")'), 'dialog')
      }
      await rowAction(`Test ${kind}`, 'Archive')
      await click('Cancel')
      assert.equal(configuration[kind === 'category' ? 'categories' : 'tags'][0].archivedAt, null)
      await rowAction(`Test ${kind}`, 'Archive'); await confirm(); await waitText('Archived')
      await rowAction(`Test ${kind}`, 'Rename'); await fill('[aria-label="Configuration name"]', `Renamed ${kind}`); await confirm(); await waitText(`Renamed ${kind}`)
      await rowAction(`Renamed ${kind}`, 'Reactivate'); await confirm(); await waitText('Active')
    }
    rejectMutation = true; failureCode = 409
    await action('Create category'); await fill('[aria-label="Configuration name"]', 'Duplicate'); await click('Confirm'); await waitText('Data changed concurrently')
    await click('Reload administration'); await waitText('Renamed category')
    failure = true; await revalidatePage(evaluate); await waitText('temporarily unavailable'); failure = false; await click('Try again'); await waitText('Renamed category')
    teams.push({ id: 1, name: 'Specialty team', scope: 'GLOBAL', regionId: null, teamLeadId: null, managerId: null, memberIds: [4] })
    catalogs.specialties.push({ id: 2, name: 'Archived specialty', archivedAt: new Date().toISOString() })
    await navigate('/admin/organization/teams/1'); await waitText('Specialty team')
    await action('Add specialty')
    assert(!(await evaluate(`document.querySelector('[aria-label="Specialty"]').textContent.includes('Archived specialty')`)))
    await fill('[aria-label="Specialty"]', '1'); await confirm(); await waitText('Remove specialty')
    await action('Remove specialty'); await confirm(); await waitText('No specialties linked')
    await action('Remove member'); await waitText('clears the Agent'); rejectMutation = true; await click('Confirm'); await waitText('Data changed concurrently'); await click('Reload administration'); await waitText('Agent Ali')
    await action('Remove member'); await confirm(); await waitText('No members assigned')
    teams[0].archivedAt = new Date().toISOString(); specialtyLinks.set('teams/1', [2])
    await revalidatePage(evaluate); await waitText('Archived specialty (ARCHIVED)')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(el=>el.textContent==='Add specialty').disabled`))
    await action('Remove specialty'); await confirm()
    accounts.find(a => a.id === 4).activatedAt = new Date().toISOString()
    await navigate('/admin/accounts'); await waitText('Agent Ali')
    await evaluate(`(() => { const row = document.querySelector('[data-account-id="4"]'); row.querySelector('.action-menu-trigger').click(); [...row.querySelectorAll('button')].find(button => button.textContent.trim() === 'Manage specialties').click() })()`)
    await waitText('Add specialty'); await action('Add specialty'); await fill('[aria-label="Specialty"]', '1'); await confirm(); await waitText('Remove specialty')
    await action('Remove specialty'); await confirm(); await waitText('No specialties linked')
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    for (const path of ['/admin/accounts', '/admin/ticket-configuration', '/admin/organization/teams/1']) {
      await navigate(path); await delay(250)
      assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), path)
    }
    console.log('PASS: configuration lifecycles, empty/error/conflict/pending, specialty links, member confirmation/errors, mobile and admin ticket isolation')
  } else if (process.argv.includes('--organization-maintenance')) {
    teams.push({ id: 1, name: 'Regional support', scope: 'REGION', regionId: 1, teamLeadId: 4, managerId: 5, memberIds: [4] })
    await navigate('/admin/organization')
    await waitText('Regional support')
    await click('Regions')
    await action('Archive')
    await click('Confirm')
    await waitText("Archive the region's active teams first.")
    assert.equal(await evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent === 'Confirm').disabled`), false)
    await absent('Reload administration')
    await click('Cancel')
    await click('Teams')
    await action('Archive')
    await waitText('Current Team/Agent operational assignments may be cleared')
    await click('Cancel')
    assert.equal(teams[0].archivedAt, undefined)
    for (const tab of ['Teams', 'Regions', 'Departments', 'Specialties']) {
      await click(tab)
      await action('Rename')
      await fill('[aria-label="Organization name"]', '   ')
      assert(await evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent === 'Confirm').disabled`))
      await fill('[aria-label="Organization name"]', `  Updated ${tab}  `)
      await confirm()
      await waitText(`Updated ${tab}`)
      await action('Archive')
      const before = mutations.length
      await evaluate(`(() => { const form = document.querySelector('dialog form'); form.requestSubmit(); form.requestSubmit(); })()`)
      await until(() => evaluate('!document.querySelector("dialog")'), 'archived')
      assert.equal(mutations.length, before + 1)
      await waitText('Archived')
      await action('Rename')
      await fill('[aria-label="Organization name"]', `Archived ${tab}`)
      await confirm()
      await waitText(`Archived ${tab}`)
    }
    assert.equal(teams[0].teamLeadId, null)
    assert.equal(teams[0].managerId, null)
    assert.deepEqual(teams[0].memberIds, [4])
    await click('Teams')
    await action('Create team')
    await fill('[aria-label="Team coverage"]', 'REGION')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Team region"]').options.length`), 1)
    await click('Cancel')
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    for (const tab of ['Regions', 'Departments', 'Specialties', 'Teams']) {
      await click(tab)
      await action('Reactivate')
      await waitText('Previously cleared assignments')
      assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
      await confirm()
      await waitText('Active')
    }
    await click('Archived Teams')
    await waitText('Team members')
    await waitText('Unassigned')
    assert.equal(teams[0].teamLeadId, null)
    assert.equal(teams[0].managerId, null)
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    assert.deepEqual(browserErrors, [])
    console.log('PASS: focused organization rename/archive/reactivate, archived rename/labels, Region 409, confirmation/cancel, duplicate submission, active-only Region selector, retained membership, cleared responsibility, mobile and admin ticket isolation')
  } else {
  await navigate('/admin')
  await until(() => evaluate("document.querySelector('h1')?.textContent === 'Administration'"), 'administration heading')
  await evaluate("document.querySelector('[aria-label=\"Administration areas\"] a[href=\"/admin/accounts\"]').click()")
  await waitText('Employee Eve')
  assert.deepEqual(
    await evaluate(`(() => {
      const cells = [...document.querySelector('[data-account-id="3"]').children]
      return { department: cells[2].textContent.trim(), region: cells[3].textContent.trim() }
    })()`),
    { department: 'Operations', region: 'Beirut' },
  )
  assert(
    !(await evaluate(
      `document.querySelector('[data-account-id="2"]').querySelector('button[aria-label^="Edit "]')!==null`,
    )),
  )
  assert(
    !(await evaluate(
      `document.querySelector('[data-account-id="1"]').querySelector('button[aria-label^="Edit "]')!==null`,
    )),
  )
  await action('Create account')
  assert.deepEqual(
    await evaluate(
      `[...document.querySelector('[aria-label="Account role"]').options].map(o=>o.value).filter(Boolean)`,
    ),
    ['MANAGER', 'AGENT', 'EMPLOYEE'],
  )
  assert(
    await evaluate(
      `[...document.querySelectorAll('button')].find(el=>el.textContent==='Confirm').disabled`,
    ),
  )
  await click('Cancel')
  for (const role of ['EMPLOYEE', 'AGENT', 'MANAGER'])
    await createUser(role, 'admin-created')
  await rowClick(3, 'Deactivate')
  await waitText('Deactivating this account')
  await waitText('refresh tokens and unused activation/reset links will be revoked')
  await waitText('No replacement person is selected automatically.')
  await confirm()
  assert.equal(accounts[2].status, 'INACTIVE')
  await rowClick(3, 'Activate')
  await waitText('Previous sessions and responsibilities are not restored')
  await confirm()
  assert.equal(accounts[2].status, 'ACTIVE')
  for (const id of [4, 6]) {
    await rowClick(id, 'Deactivate')
    await confirm()
    assert.equal(accounts.find((a) => a.id === id).status, 'INACTIVE')
    await rowClick(id, 'Activate')
    await confirm()
    assert.equal(accounts.find((a) => a.id === id).status, 'ACTIVE')
  }
  await absent('Delete user')
  console.log(
    'PASS: ADMIN account creation matrix, safe directory labels, lifecycle confirmations, no privileged/deletion controls',
  )
  await navigate('/admin/organization')
  await waitText('No records yet')
  for (const [tab, name] of [
    ['Regions', 'Tripoli'],
    ['Departments', 'Finance'],
    ['Specialties', 'Identity'],
  ]) {
    await click(tab)
    await action(
      `Create ${tab === 'Specialties' ? 'specialty' : tab.toLowerCase().slice(0, -1)}`,
    )
    await fill('[aria-label="Organization name"]', name)
    await confirm()
    await waitText(name)
  }
  await click('Teams')
  await action('Create team')
  await fill('[aria-label="Organization name"]', 'Regional support')
  await fill('[aria-label="Team coverage"]', 'REGION')
  assert(
    await evaluate(
      `[...document.querySelectorAll('button')].find(el=>el.textContent==='Confirm').disabled`,
    ),
  )
  await fill('[aria-label="Team region"]', '1')
  await confirm()
  await waitText('Regional support')
  await action('Create team')
  await fill('[aria-label="Organization name"]', 'Global support')
  await fill('[aria-label="Team coverage"]', 'REGION')
  await fill('[aria-label="Team region"]', '1')
  await fill('[aria-label="Team coverage"]', 'GLOBAL')
  await confirm()
  await waitText('Global support')
  assert.equal(teams[1].regionId, null)
  await click('Regional support')
  await waitText('Team members')
  await waitText('REGION - Beirut')
  const extraIds = new Set(Array.from({length: 30}, (_, i) => 9000 + i))
  accounts.push(...[...extraIds].map(id => ({ id, displayName: `Candidate ${id}`, role: 'AGENT', status: 'ACTIVE', activatedAt: '2026-01-01T00:00:00Z' })))
  await action('Add member')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length === 20`), 'bounded initial Agent page without search')
  assert(!await evaluate(`document.querySelector('.people-picker').textContent.includes('Unassigned') || document.querySelector('.people-picker').textContent.includes('Manager Sara')`))
  await click('Load more')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length > 20`), 'candidate continuation')
  await fill('.people-picker input[type="search"]', 'Agent Ali')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length === 1`), 'candidate search narrows')
  await fill('.people-picker input[type="search"]', 'No matching Agent')
  await waitText('No eligible matches.')
  await fill('.people-picker input[type="search"]', '')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length === 20`), 'cleared search restores first bounded page')
  await evaluate(`document.querySelector('.people-result input').focus()`)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
  assert(await evaluate(`!!document.querySelector('.people-result input:checked') && !!document.activeElement.closest('dialog')`))
  await click('Cancel')
  for (let i=accounts.length-1;i>=0;i--) if (extraIds.has(accounts[i].id)) accounts.splice(i,1)
  await waitText('Team specialties')
  await waitText('Team specialty coverage is separate from individual Agent specialties.')
  console.log('PASS: immediate bounded Agents, load more, search/empty, native keyboard selection and separate Team specialty explanation')
  accounts.find(a => a.id === 4).region = { id: 1, name: 'Beirut' }
  const supportDepartment = { id: catalogs.departments.length + 1, name: 'Support' }
  catalogs.departments.push(supportDepartment)
  accounts.find(a => a.id === 4).department = catalogs.departments[0]
  accounts.find(a => a.id === 5).department = supportDepartment
  specialtyLinks.set('agents/4', [1])
  await action('Add member')
  await absent('Inactive agent')
  await fill('.people-picker', '4')
  await confirm()
  await waitText('Agent Ali')
  await action('Add member')
  await fill('.people-picker', '5')
  await confirm()
  await waitText('Agent Maya')
  assert.deepEqual(
    await evaluate(`[...document.querySelectorAll('.team-members-table thead th')].map(cell => cell.textContent.trim())`),
    ['Member', 'Email', 'Specialties', 'Region', 'Department', 'Status', 'Actions'],
  )
  assert.equal(
    await evaluate(`getComputedStyle(document.querySelector('.team-members-table tbody tr')).display`),
    'table-row',
  )
  await send('Emulation.setDeviceMetricsOverride', { width: 820, height: 1050, deviceScaleFactor: 1, mobile: false })
  const memberToolbarLayout = await evaluate(`(() => {
    const search = document.querySelector('.team-member-search').getBoundingClientRect()
    const filters = [...document.querySelectorAll('.team-member-toolbar .multi-select-filter')]
      .map(filter => filter.getBoundingClientRect())
    return {
      searchWidth: search.width,
      searchBottom: search.bottom,
      filtersTop: filters.map(filter => filter.top),
    }
  })()`)
  assert(memberToolbarLayout.searchWidth > 500)
  assert(memberToolbarLayout.filtersTop.every(top => top === memberToolbarLayout.filtersTop[0]))
  assert(memberToolbarLayout.searchBottom < memberToolbarLayout.filtersTop[0])
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false })
  const aliRow = () =>
    evaluate(`[...document.querySelectorAll('.team-members-table tbody tr')]
      .find(row => row.textContent.includes('Agent Ali'))?.textContent ?? ''`)
  assert((await aliRow()).includes('ali@example.test'))
  assert((await aliRow()).includes('Networking'))
  assert((await aliRow()).includes('Beirut'))
  assert((await aliRow()).includes('Operations'))
  assert(!(await aliRow()).includes('AGENT'))
  const toggleMemberFilter = label => evaluate(`(() => {
    const filter = [...document.querySelectorAll('.team-member-toolbar details')]
      .find(item => item.querySelector('summary[data-filter="${label}"]'));
    filter.open = true;
    filter.querySelector('input').click();
  })()`)
  await toggleMemberFilter('Member specialties')
  await until(() => evaluate(`document.querySelectorAll('.team-members-table tbody tr').length === 1`), 'specialty filter narrows team members')
  assert((await aliRow()).includes('Agent Ali'))
  await toggleMemberFilter('Member specialties')
  await until(() => evaluate(`document.querySelectorAll('.team-members-table tbody tr').length === 2`), 'cleared specialty filter restores members')
  await toggleMemberFilter('Member regions')
  await until(() => evaluate(`document.querySelectorAll('.team-members-table tbody tr').length === 1`), 'region filter narrows team members')
  assert((await aliRow()).includes('Agent Ali'))
  await toggleMemberFilter('Member regions')
  await until(() => evaluate(`document.querySelectorAll('.team-members-table tbody tr').length === 2`), 'cleared region filter restores members')
  await toggleMemberFilter('Member departments')
  await until(() => evaluate(`document.querySelectorAll('.team-members-table tbody tr').length === 1`), 'department filter narrows team members')
  assert((await aliRow()).includes('Agent Ali'))
  await toggleMemberFilter('Member departments')
  await until(() => evaluate(`document.querySelectorAll('.team-members-table tbody tr').length === 2`), 'cleared department filter restores members')
  await action('Assign Team Lead')
  await fill('.people-picker', '4')
  await confirm()
  await waitText('Remove Team Lead')
  assert(
    await evaluate(
      `[...document.querySelectorAll('.admin-row')].find(row=>row.textContent.includes('Agent Ali')).querySelector('button').disabled`,
    ),
  )
  await action('Assign TeamManager')
  await waitText('organizational only')
  await fill('.people-picker', '6')
  await confirm()
  await waitText('Manager Sara')
  assert(
    !(await evaluate(
      `[...document.querySelectorAll('button')].some(el=>el.textContent==='Assign TeamManager')`,
    )),
  )
  await navigate('/admin/organization/teams/2')
  await waitText('GLOBAL - all regions')
  await action('Add member')
  await setMultiSelectFilter(evaluate, 'Department', 'Support')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length === 1`), 'department filter narrows add-member candidates')
  assert(await evaluate(`document.querySelector('.people-result').textContent.includes('Agent Maya')`))
  assert(await evaluate(`document.querySelector('.people-result').textContent.includes('Department: Support')`))
  await setMultiSelectFilter(evaluate, 'Department')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length > 1`), 'cleared department filter restores add-member candidates')
  await fill('.people-picker', '4')
  await confirm()
  await waitText('Agent Ali')
  await waitText('Team Lead · Regional support')
  await action('Assign Team Lead')
  assert(
    !(await evaluate(
      `!!document.querySelector('.people-picker input[type=radio][value="4"]')`,
    )),
  )
  await click('Cancel')
  await action('Assign TeamManager')
  await fill('.people-picker', '6')
  await confirm()
  await waitText('Manager Sara')
  assert.equal(teams[0].managerId, teams[1].managerId)
  await action('Remove TeamManager')
  await confirm()
  await waitText('Assign TeamManager')
  assert.equal(teams[1].managerId, null)
  await navigate('/admin/organization/teams/1')
  await waitText('Regional support')
  await action('Assign Team Lead')
  await fill('.people-picker', '5')
  await confirm()
  assert.equal(teams[0].teamLeadId, 5)
  await action('Remove Team Lead')
  await confirm()
  await waitText('Assign Team Lead')
  assert.equal(teams[0].teamLeadId, null)
  await evaluate(
    `[...document.querySelectorAll('.admin-row')].find(row=>row.textContent.includes('Agent Ali')).querySelector('button').click()`,
  )
  await confirm()
  assert.deepEqual(teams[0].memberIds, [5])
  await action('Remove TeamManager')
  await confirm()
  assert.equal(teams[0].managerId, null)
  console.log(
    'PASS: all exposed catalog/team creation, coverage, multiple memberships, Team Lead constraints/replacement/removal, organizational manager assignment/removal',
  )
  await action('Add member')
  await fill('.people-picker', '4')
  rejectMutation = true
  await click('Confirm')
  await waitText('Reload administration')
  assert(
    await evaluate(
      `[...document.querySelectorAll('button')].find(el=>el.textContent==='Confirm').disabled`,
    ),
  )
  await click('Reload administration')
  await waitText('Regional support')
  for (const code of [403, 404]) {
    await action('Add member')
    await fill('.people-picker', '4')
    failureCode = code
    rejectMutation = true
    await click('Confirm')
    await waitText('Reload administration')
    await click('Reload administration')
    await waitText('Regional support')
  }
  failureCode = 409
  failure = true
  await revalidatePage(evaluate)
  await waitText('Administration temporarily unavailable')
  failure = false
  await click('Try again')
  await waitText('Regional support')
  await navigate('/admin/organization/teams/999')
  await waitText('Team not found')
  console.log('PASS: 403/404/409 reload, missing team, network error and retry')
  await navigate('/admin')
  await waitText('Administration')
  assert(
    await evaluate(`!!document.querySelector('nav a[href="/admin/ticket-routing"]')`),
    'ADMIN navigation exposes ticket routing',
  )
  const adminRoutingRequests = requests.length
  await navigate('/admin/ticket-routing')
  await waitText('Ticket routing')
  await until(
    () => requests.slice(adminRoutingRequests).includes('GET /ticket-configuration/routing'),
    'ADMIN loads routing controls',
  )
  user = { ...user, id: 2, displayName: 'Root user', role: 'SUPER_ADMIN' }
  await navigate('/admin/ticket-routing')
  await waitText('Ticket routing')
  await waitText('Give every eligible Manager an equal turn')
  await waitText('fewest active tickets')
  await waitText('Retained archived specialties')
  assert(
    await evaluate(
      'document.querySelector(\'[aria-label="Retired category specialties"]\') === null',
    ),
    'archived categories must be read-only',
  )
  await evaluate(
    'document.querySelector(\'input[value="LEAST_ACTIVE_TICKETS"]\').click()',
  )
  await click('Save routing settings')
  assert.equal(routingConfiguration.strategy, 'LEAST_ACTIVE_TICKETS')
  await checkLabel('Enable automatic routing')
  await click('Save routing settings')
  assert.equal(routingConfiguration.enabled, true)
  await evaluate(`(() => {
    const network = [...document.querySelectorAll('.ticket-routing-category')]
      .find(section => section.querySelector('h3')?.textContent === 'Network')
    const label = [...network.querySelectorAll('label')]
      .find(item => item.textContent.trim() === 'Desktop Support')
    label.querySelector('input').click()
  })()`)
  await click('Save mappings')
  assert.deepEqual(
    routingConfiguration.categories.find((category) => category.id === 2)
      .specialties.map((specialty) => specialty.id),
    [2],
  )
  await navigate('/admin/ticket-routing')
  await waitText('On for new tickets')
  console.log(
    'PASS: SUPER_ADMIN routing settings, fair strategy explanations, confirmation, active specialty mapping, archived category read-only behavior, and ADMIN access',
  )
  {
    const saved = user
    user = { ...user, role: 'ADMIN' }
    await navigate('/admin')
    await waitText('Administration')
    assert(await evaluate(`!!document.querySelector('nav a[href="/admin/settings"]')`), 'admins get business settings')
    await navigate('/admin/settings')
    await waitText('Business settings')
    await until(() => evaluate(`!!document.querySelector('[aria-label="AI routing suggestions"]')`), 'admin settings page loaded')
    assert(await evaluate(`document.querySelector('[aria-label="AI routing suggestions"]').disabled`), 'AI switches are read-only for admins')
    assert(await evaluate(`document.querySelector('[aria-label="Keyword only"]').disabled`), 'search mode is read-only for admins')
    assert(await evaluate(`document.querySelector('[aria-label="Email notifications after"]').disabled`), 'email delay is read-only for admins')
    assert(!await evaluate(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Save search limits')`), 'no save for locked settings')
    assert(await evaluate(`document.querySelector('[aria-label="Daily database backup"]').disabled`), 'backup switch is read-only for admins')
    assert(await evaluate(`document.querySelector('[aria-label="Start the backup at"]').disabled`), 'backup time is read-only for admins')
    assert(!await evaluate(`document.querySelector('[aria-label="Require two-step sign-in for agents"]').disabled`), 'admins may require two-step sign-in per role')
    await evaluate(`document.querySelector('[aria-label="Require two-step sign-in for agents"]').click()`)
    await until(() => settings.mfaRequiredAgents === true, 'admin required two-step sign-in for agents')
    settings.mfaRequiredAgents = false
    await fill('[aria-label="Flag tickets with no activity after"]', '5')
    await click('Save ticket timing')
    await until(() => settings.staleTicketDays === 5, 'admin saved a business setting')
    settings.staleTicketDays = 3

    // The home overview: only what needs attention, each linking to the fix.
    await navigate('/admin')
    await waitText('Needs your attention')
    await waitText('2 requests waiting for approval')
    await waitText("1 with an inactive or overdue approver · 1 waiting for the requester's answer")
    await waitText('2 people without a line manager')
    await waitText('1 activation email failed: resend from Accounts.')
    await waitText("1 category routing can't place")
    assert(await evaluate(`!!document.querySelector('.attention-list a[href="/admin/accounts?noLineManager=true"]')`), 'links to the filtered accounts list')
    assert(!await evaluate(`document.body.textContent.includes('Two-step sign-in')`), 'items with nothing to report stay hidden')
    assert(!await evaluate(`document.body.textContent.includes('System health')`), 'admins get no system health item')
    await waitText('Admin user created the team Regional support')
    await evaluate(`document.querySelector('.attention-list a[href="/admin/approvals"]').click()`)
    await until(() => evaluate('location.pathname === "/admin/approvals"'), 'overview links to waiting approvals')
    await waitText('New laptop for Eve')

    // Waiting approvals: skip one; your own request offers no actions.
    assert(await evaluate(`!!document.querySelector('nav a[href="/admin/approvals"]')`), 'admins see Waiting approvals')
    await navigate('/admin/approvals')
    await waitText('New laptop for Eve')
    await waitText("Waiting for the requester's answer")
    await waitText("This is your own request: you can't approve or skip it.")
    assert.equal(
      await evaluate(`[...document.querySelectorAll('button')].filter(b => b.textContent === 'Skip approval').length`),
      1,
      'no skip button on your own request',
    )
    await click('Skip approval')
    await waitText('Skip approval for request #501?')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Confirm').disabled`), 'a reason is required')
    await fill('[aria-label="Reason"]', 'Manager Sara left the company last week.')
    await click('Confirm')
    await until(() => adminApprovalActions.length === 1, 'admin skipped the approval')
    assert.deepEqual(adminApprovalActions[0], { ticketId: 501, action: 'skip', reason: 'Manager Sara left the company last week.' })
    await until(() => evaluate(`!document.body.textContent.includes('New laptop for Eve')`), 'skipped request leaves the list')

    user = { ...user, role: 'SUPER_ADMIN' }
    // Transfer ownership: needs the admin to have two-step sign-in.
    await navigate('/admin/accounts')
    await waitText('Admin user')
    await click('Transfer ownership')
    await waitText('Make Admin user the super admin?')
    await waitText('Admin user has not set up two-step sign-in.')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Confirm').disabled`), 'no transfer without their two-step sign-in')
    await click('Cancel')
    accounts[0].mfaEnabled = true
    await navigate('/admin/accounts')
    await waitText('Admin user')
    await click('Transfer ownership')
    await fill('[aria-label="Code from your authenticator app"]', '123456')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Confirm').disabled`), 'password is required')
    await fill('input[type="password"]', 'Root-password-1!')
    await click('Confirm')
    await until(() => ownershipTransfers.length === 1, 'ownership transferred')
    assert.deepEqual(ownershipTransfers[0], { id: 1, password: 'Root-password-1!', code: '123456' })
    delete accounts[0].mfaEnabled

    await navigate('/admin/settings')
    await waitText('System settings')
    // The page loads on first visit; the nav already says "System settings".
    await until(() => evaluate(`!!document.querySelector('[aria-label="AI routing suggestions"]')`), 'settings page loaded')
    assert(await evaluate(`document.querySelector('[aria-label="AI routing suggestions"]').checked === false`))
    await evaluate(`document.querySelector('[aria-label="AI assistance on new tickets"]').click()`)
    await waitText('The change applies right away.')
    assert.equal(settings.aiDraftAssistance, false)
    await evaluate(`document.querySelector('[aria-label="Keyword only"]').click()`)
    await until(() => settings.helpSearchMode === 'KEYWORD', 'search mode saved')
    await fill('[aria-label="New AI searches per person"]', '0.5')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Save search limits').disabled`), 'fractions rejected')
    await fill('[aria-label="New AI searches per person"]', '30')
    await click('Save search limits')
    await until(() => settings.helpSearchHourlyLimit === 30, 'limit saved')
    await fill('[aria-label="Close resolved tickets after"]', '48')
    await click('Save ticket timing')
    await until(() => settings.autoCloseAfterHours === 48, 'timing saved')
    assert.equal(settings.waitingReminderMax, 2, 'only changed fields are sent')
    await fill('[aria-label="Critical first response target in hours"]', '0.5')
    await click('Save priority & targets')
    await until(() => settings.slaCriticalResponseMinutes === 30, 'targets saved in minutes')
    assert.equal(settings.slaHighResponseMinutes, 240, 'only changed targets are sent')
    await fill('[aria-label="Start the backup at"]', '03:30')
    await click('Save backup time')
    await until(() => settings.backupTimeMinute === 210, 'backup time saved in minutes')
    await navigate('/admin/system-health')
    await waitText('Database backup')
    await waitText('no backup has succeeded yet')
    await click('Back up now')
    await until(() => backupsStarted === 1, 'backup started')
    await waitText('Backup started.')
    await waitText('daily/2026-12-10T020000Z-run1.dump.enc')
    assert(await evaluate(`document.body.textContent.includes('pg_dump 17.7')`), 'pg_dump version shown')
    console.log('PASS: super admin sets the backup time, sees backup health and starts a backup; admins see backup settings read-only')
    await navigate('/admin/announcements')
    await waitText('No announcements yet.')
    await click('New announcement')
    await fill('[aria-label="Announcement message"]', 'Email is down, we are on it')
    await evaluate(`document.querySelector('[aria-label="Outage"]').click()`)
    await waitText('Preview')
    await click('Confirm')
    await until(() => announcements.length === 1 && announcements[0].level === 'OUTAGE', 'announcement published')
    await until(async () => await evaluate(`!!document.querySelector('.announcements [role="alert"]')?.textContent.includes('Email is down')`), 'outage banner shown')
    assert(!await evaluate(`!!document.querySelector('.announcements [aria-label="Dismiss announcement"]')`), 'outages cannot be dismissed')
    await click('End now')
    await until(() => announcements[0].state === 'ENDED', 'announcement ended')
    await until(async () => !await evaluate(`!!document.querySelector('.announcements')`), 'banner removed')
    user = saved
    console.log('PASS: admins publish an outage banner everyone sees, which cannot be dismissed, and end it')
    console.log('PASS: super admin AI switches, search mode, search limits, ticket timings and response targets save immediately; admins change business rules only')
  }
  await navigate('/admin/accounts')
  await waitText('Accounts')
  await action('Create account')
  assert.deepEqual(
    await evaluate(
      `[...document.querySelector('[aria-label="Account role"]').options].map(o=>o.value).filter(Boolean)`,
    ),
    ['ADMIN', 'MANAGER', 'AGENT', 'EMPLOYEE'],
  )
  await click('Cancel')
  for (const role of ['ADMIN', 'MANAGER', 'AGENT', 'EMPLOYEE'])
    await createUser(role, 'root-created')
  await rowClick(1, 'Deactivate')
  await confirm()
  assert.equal(accounts[0].status, 'INACTIVE')
  await rowClick(1, 'Activate')
  await confirm()
  assert.equal(accounts[0].status, 'ACTIVE')
  assert(
    !(await evaluate(
      `!!document.querySelector('[data-account-id="2"]').querySelector('button[aria-label^="Edit "]')`,
    )),
  )
  for (const id of [3, 4, 6]) {
    await rowClick(id, 'Deactivate')
    await confirm()
    assert.equal(accounts.find((a) => a.id === id).status, 'INACTIVE')
    await rowClick(id, 'Activate')
    await confirm()
    assert.equal(accounts.find((a) => a.id === id).status, 'ACTIVE')
  }
  const originalAccountsLength = accounts.length
  for (let i = 0; i < 61; i++) accounts.push({ id: 1000 + i, displayName: `scale account ${i}`, email: `scale${i}@example.test`, role: i < 30 ? 'AGENT' : 'EMPLOYEE', status: i < 30 ? 'INACTIVE' : 'ACTIVE', region: null, department: null })
  await navigate('/admin/accounts?search=scale')
  await until(() => evaluate("document.querySelectorAll('[data-account-id]').length === 25"), 'bounded directory')
  await click('Load more')
  await until(() => evaluate("document.querySelectorAll('[data-account-id]').length === 50"), 'directory continuation')
  await click('Load more')
  await until(() => evaluate("document.querySelectorAll('[data-account-id]').length === 61"), 'directory final page')
  await waitText('End of results')
  await setMultiSelectFilter(evaluate, 'Account role filter', 'AGENT')
  await until(() => evaluate("document.querySelectorAll('[data-account-id]').length === 25 && !document.querySelector('[data-account-id=\"1060\"]')"), 'role reset')
  await setMultiSelectFilter(evaluate, 'Account status filter', 'Active')
  await waitText('No matching accounts')
  await navigate('/admin/accounts?search=scale&role=EMPLOYEE&status=ACTIVE')
  await until(() => evaluate("document.querySelectorAll('[data-account-id]').length === 25"), 'directory deep filters')
  assert.equal(await evaluate("document.querySelector('[data-filter=\"Account role filter\"]').textContent.trim()"), 'Account role filter: EMPLOYEE')
  const scaleTeam = teams.find(t => t.id === 1)
  const originalMemberIds = scaleTeam.memberIds
  scaleTeam.memberIds = accounts.filter(a => a.id >= 1000).map(a => a.id)
  await navigate('/admin/organization/teams/1')
  await waitText('Load more')
  await fill('[aria-label="Search team members"]', 'scale account 60')
  await waitText('scale account 60')
  await until(() => evaluate("!document.body.textContent.includes('scale account 59')"), 'member search is server scoped')
  scaleTeam.memberIds = originalMemberIds
  accounts.splice(originalAccountsLength)
  await navigate('/admin/accounts')
  await waitText('Accounts')
  console.log('PASS: bounded account pages, role/status/search reset, deep reload and member lookup pagination')
  const before = refreshCount
  expired = true
  await createUser('EMPLOYEE', 'renewed')
  assert.equal(refreshCount, before + 1)
  await fill('[aria-label="Search accounts"]', 'no such identity')
  await waitText('No matching accounts')
  await fill('[aria-label="Search accounts"]', '')
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  })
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
  const screenshot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(
    join(tmpdir(), 'eds-admin-mobile.png'),
    Buffer.from(screenshot.data, 'base64'),
  )
  console.log(
    'PASS: SUPER_ADMIN requested creation matrix, lifecycle authority, no SUPER_ADMIN mutation, account-creation token recovery and mobile layout',
  )
  for (const role of ['ADMIN', 'SUPER_ADMIN']) {
    user = { ...user, role }
    for (const path of [
      '/work/intake',
      '/work/tickets/142',
      '/work/subtasks/1',
    ]) {
      const count = requests.length
      await navigate(path)
      await waitText('This page is not available')
      assert(
        !requests
          .slice(count)
          .some(
            (r) => r.includes('/tickets') || r.includes('/ticket-workspace'),
          ),
      )
    }
    const beforeUnrelated = requests.length
    requesterDenial = true
    await navigate('/tickets/142')
    await waitText('This ticket could not be found or is no longer available to you.')
    assert(requests.slice(beforeUnrelated).includes('GET /tickets/142'))
    assert(!requests.slice(beforeUnrelated).some(r => r.includes('/ticket-workspace') || r.includes('/internal-notes') || r.includes('/subtasks')))
    requesterDenial = false
  }
  for (const role of ['EMPLOYEE', 'AGENT', 'MANAGER']) {
    user = { ...user, role }
    for (const path of [
      '/admin',
      '/admin/accounts',
      '/admin/organization',
      '/admin/organization/teams/1',
      '/admin/ticket-routing',
    ]) {
      const count = requests.length
      await navigate(path)
      await waitText('This page is not available')
      assert(
        !requests
          .slice(count)
          .some((r) => r.includes('/users') || r.includes('/organization')),
      )
    }
  }
  user = accounts.find(a => a.role === 'SUPER_ADMIN')
  await navigate('/admin/accounts')
  await waitText('Pending verification')
  const invited = accounts.find(a => a.role === 'ADMIN' && a.activatedAt === null)
  assert(invited)
  await evaluate(`(() => { const row = document.querySelector('[data-account-id="${invited.id}"]'); row.querySelector('.action-menu-trigger').click(); [...row.querySelectorAll('button')].find(b => b.textContent.trim() === '${invited.activatedAt ? 'Send password reset' : 'Resend activation'}').click() })()`)
  await waitText('Instructions sent to the account email.')
  const activation = securityMail.filter(m => m.account.id === invited.id && m.type === 'activation').at(-1)
  securitySession = false
  await navigate(`/activate#token=${activation.token}`)
  await waitText('Activate account')
  assert.equal(await evaluate('location.hash'), '')
  assert(!(await evaluate('JSON.stringify(localStorage) + JSON.stringify(sessionStorage)')).includes(activation.token))
  await fill('input[autocomplete="new-password"]', 'UserChosenPassword123!')
  await fill('input[autocomplete="new-password"]:last-of-type', 'UserChosenPassword123!')
  await fill('label:nth-child(2) input', 'UserChosenPassword123!')
  await click('Save password')
  await waitText('Your account is verified')
  assert.equal(await evaluate('location.pathname'), '/activate')
  await click('Sign in')
  await waitText('Forgot password?')
  await fill('input[name="email"], input[type="email"]', invited.email)
  await fill('input[type="password"]', 'UserChosenPassword123!')
  await evaluate(`document.querySelector('form').requestSubmit()`)
  await until(() => evaluate("document.querySelector('h1')?.textContent === 'Administration'"), 'administration heading')
  user = accounts.find(a => a.role === 'SUPER_ADMIN')
  await navigate('/admin/accounts')
  await waitText('Send password reset')
  await evaluate(`(() => { const row = document.querySelector('[data-account-id="${invited.id}"]'); row.querySelector('.action-menu-trigger').click(); [...row.querySelectorAll('button')].find(b => b.textContent.trim() === '${invited.activatedAt ? 'Send password reset' : 'Resend activation'}').click() })()`)
  await waitText('Instructions sent to the account email.')
  assert(securityMail.some(m => m.account.id === invited.id && m.type === 'reset'))
  securitySession = false
  await navigate('/forgot-password')
  await fill('input[name="email"], input[type="email"]', invited.email)
  await click('Send reset instructions')
  await waitText('If this email is associated with an eligible Kino Service Desk account')
  const reset = securityMail.filter(m => m.account.id === invited.id && m.type === 'reset').at(-1)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  securitySession = true
  user = invited
  await navigate(`/reset-password#token=${reset.token}`)
  await waitText('Reset password')
  assert.equal(await evaluate('location.hash'), '')
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  await fill('label:nth-child(1) input', 'NewUserPassword456!')
  await fill('label:nth-child(2) input', 'Mismatch')
  assert(await evaluate('document.querySelector("button[type=submit]").disabled'))
  await waitText('Both password fields must match.')
  await fill('label:nth-child(2) input', 'NewUserPassword456!')
  await click('Save password')
  await waitText('Your password has been changed')
  assert.equal(await evaluate('location.pathname'), '/reset-password')
  await click('Sign in')
  await waitText('Welcome back')
  await fill('input[name="email"], input[type="email"]', invited.email)
  await fill('input[type="password"]', 'UserChosenPassword123!')
  await evaluate(`document.querySelector('form').requestSubmit()`)
  await waitText('Invalid credentials')
  await fill('input[type="password"]', 'NewUserPassword456!')
  await evaluate(`document.querySelector('form').requestSubmit()`)
  await until(() => evaluate("document.querySelector('h1')?.textContent === 'Administration'"), 'administration heading')
  securitySession = false
  await navigate(`/reset-password#token=${reset.token}`)
  await fill('label:nth-child(1) input', 'AnotherPassword789!')
  await fill('label:nth-child(2) input', 'AnotherPassword789!')
  await click('Save password')
  await waitText('Invalid, expired or used link')
  await navigate('/activate')
  await waitText('No link was supplied')
  await navigate('/resend-activation')
  securityRateLimit = true
  await fill('input[name="email"], input[type="email"]', 'unknown@example.test')
  await click('Send activation instructions')
  await waitText('Too many requests')
  securityRateLimit = false
  await click('Send activation instructions')
  await waitText('If this email belongs to an account that still needs activation')
  console.log('PASS: activation mail, memory-only fragment, no auto-login, user-owned passwords, admin resend/reset links, forgot/reset, old password rejection, replay, rate limits and mobile security pages')
  }
  assert.deepEqual(browserErrors, [])
  console.log(
    'PASS: protected administration routes, unrelated requester ticket denial, no support authority, no runtime/console errors',
  )
  a11y.finish()
  console.log('Administration browser acceptance checks passed.')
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
