import { submitDialog } from './submit-dialog.mjs'
import { createA11y } from './a11y.mjs'
import { cleanUp } from './cleanup.mjs'
import { startBrowser } from './browser.mjs'
import { recordOutput, saveFailure } from './failure-report.mjs'
import { createDroppedRequests, droppedRequestsSettled } from './dropped-requests.mjs'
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
import { pageFixture, numberedFixture } from './list-fixture.mjs'
import { notificationSocketFixture } from './notification-socket-fixture.mjs'
import { checkedFilterOptions, setMultiSelectFilter } from './multi-select-filter.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import {
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
const a11y = createA11y(['administration', ...process.argv.slice(2).map((arg) => arg.replace(/^--/, ''))].join('-'), () => user.role)
const liveNotifications = notificationSocketFixture()

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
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
const serverLog = recordOutput(preview)
let previewFailure = ''
preview.stderr.on('data', (data) => {
  previewFailure += data.toString()
})
const browser = startBrowser({ prefix: 'eds-browser-', args: ['--window-size=1440,1050', '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'] })
let socket
let serial = 0
let closing = false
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
const followed = new Map()
const announcements = []
const settings = { aiAgent: false, aiVoiceDictation: true, aiKnowledgeSuggestions: true, helpSearchMode: 'HYBRID', autoCloseAfterHours: 72, autoCloseWarningHours: 24, waitingReminderAfterHours: 48, waitingReminderMax: 2, waitingAutoCloseAfterHours: 168, notificationEmailDelaySeconds: 120, helpSearchHourlyLimit: 20, helpSearchDailyLimit: 1000, defaultPriority: 'MEDIUM', slaCriticalResponseMinutes: 60, slaCriticalResolutionMinutes: 480, slaHighResponseMinutes: 240, slaHighResolutionMinutes: 960, slaMediumResponseMinutes: 480, slaMediumResolutionMinutes: 2400, slaLowResponseMinutes: 960, slaLowResolutionMinutes: 4800, slaCriticalAroundClock: true, businessTimezone: 'UTC', businessDays: [1, 2, 3, 4, 5], businessDayStartMinute: 540, businessDayEndMinute: 1020, staleTicketDays: 3, approvalReminderHours: 48, approvalReminderMax: 2, approvalEscalationDays: 5, backupEnabled: true, backupTimeMinute: 120, mfaRequiredManagers: false, mfaRequiredAgents: false, mfaRequiredEmployees: false }
const mfaImpactQueries = []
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
  services: { mail: { configured: true }, docling: { configured: false }, gemini: { configured: false }, valkey: { configured: true, reachable: true, latencyMs: 1 } },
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
  managers: t.managerIds.map((managerId) => ({ managerId, manager: accounts.find((a) => a.id === managerId) })),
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
  if (path === '/auth/link-check') {
    const type = body.action === 'activate' ? 'activation' : 'reset'
    return [200, { usable: securityMail.some(m => m.token === body.token && m.type === type && !m.used) }]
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
  const unlocked = path.match(/^\/auth\/accounts\/(\d+)\/unlock$/)
  if (unlocked && request.method === 'POST') {
    accounts.find(a => a.id === Number(unlocked[1])).lockedAt = null
    return [201, { unlocked: true }]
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
  if (path === '/ticket-workspace' && ['AGENT', 'MANAGER'].includes(user.role))
    return [200, { teams: [] }]
  if (process.argv.includes('--identity-lifecycle')) {
    const own = { id: 42, requesterId: user.id, title: 'Own support request', description: 'Help please', status: 'NEW', priority: 'MEDIUM', categoryId: 1, allRegions: true, allDepartments: true, tagIds: [], affectedRegionIds: [], affectedDepartmentIds: [], assignedTeamId: null, assignedAgentId: null, ownership: {team:null,managers:[],agent:null}, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), currentCycle: null }
    if (path === '/ticket-workspace') return [200, {teams:[]}]
    if (path === '/ticket-options') return [200, {categories:[{id:1,name:'IT'}],tags:[],regions:[],departments:[]}]
    if (path === '/tickets/summary') return [200, {counts:[1,0,0]}]
    if (path === '/tickets') { assert.equal(url.searchParams.get('queue'), 'requests'); return [200, numberedFixture([own], url)] }
    if (path === '/tickets/42') return [200, own]
    if (path === '/tickets/42/changes') return [200, { items: [], hasMore: false, nextCursor: null }]
    if (path === '/tickets/42/history') return [200, {ticketId:42,cycles:[],currentCycleId:null,subtasksAccess:'NONE',hasMore:false,nextCursor:null}]
    if (path === '/tickets/42/attachments') return [200, []]
    if (path === '/tickets/42/messages') return [200, {records:[],cycles:[],canPost:true,canReadNotes:false,hasMore:false,nextCursor:null}]
  }
  if (requesterDenial && request.method === 'GET') {
    if (path === '/tickets/142' || path === '/tickets/142/history' || path === '/tickets/142/changes') return [404, { message: 'Ticket not found' }]
    if (path === '/ticket-options') return [200, { categories: [], tags: [], regions: [], departments: [] }]
  }
  if (path === '/ticket-options/regions') return [200, [{ id: 1, name: 'Beirut', archived: false }]]
  if (path === '/users/profile/details') return [200, { displayName: 'Admin user', jobTitle: null, phoneNumber: null, regionId: null }]
  if (path === '/users/profile/line-managers') return [200, { primary: null, secondary: [] }]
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
  const removed = request.method === 'DELETE' && /^\/announcements\/(\d+)$/.exec(path)
  if (removed) {
    announcements.splice(announcements.findIndex((a) => a.id === Number(removed[1])), 1)
    return [200, { message: 'Announcement deleted' }]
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
  if (path === '/auth/mfa/requirement-impact' && request.method === 'GET') {
    mfaImpactQueries.push(url.search)
    return [200, { people: 3 }]
  }
  if (path === '/settings/retention' && request.method === 'GET')
    return ['ADMIN', 'SUPER_ADMIN'].includes(user.role)
      ? [200, { periods: { anonymizeAfterDays: 1095, deleteAnonymizedAfterDays: null, attachmentDays: 365, auditSecurityDays: 365, auditBusinessDays: 1825, autoEraseInactiveAfterDays: null, assistantConversationDays: 90 }, pending: {}, minimums: { anonymizeAfterDays: 365, deleteAnonymizedAfterDays: 366, attachmentDays: 30, auditSecurityDays: 365, auditBusinessDays: 365, autoEraseInactiveAfterDays: 365, assistantConversationDays: 7 }, fixed: { mfaChallengeDays: 1, refreshTokenDays: 7, sessionDays: 30, notificationDays: 180, auditIpDays: 90 }, shorteningDelayDays: 7, lastRunAt: null, updatedAt: null }]
      : [403, { message: 'Forbidden' }]
  if (path === '/privacy/erasure-blocked') return ['ADMIN', 'SUPER_ADMIN'].includes(user.role) ? [200, []] : [403, { message: 'Forbidden' }]
  if (path === '/settings' && request.method === 'GET') return ['ADMIN', 'SUPER_ADMIN'].includes(user.role) ? [200, settings] : [403, { message: 'Forbidden' }]
  if (path === '/settings' && request.method === 'PUT') {
    const technical = ['aiAgent', 'aiVoiceDictation', 'aiKnowledgeSuggestions', 'helpSearchMode', 'helpSearchHourlyLimit', 'helpSearchDailyLimit', 'notificationEmailDelaySeconds', 'backupEnabled', 'backupTimeMinute']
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
      teamsWithoutManager: teams.filter((team) => !team.archivedAt && !team.managerIds.length).length,
      unroutableCategories: [{ id: 9, name: 'Facilities' }],
      announcement: null,
      recentChanges: [{ id: 1, createdAt: new Date().toISOString(), action: 'team.created', entityType: 'Team', entityId: '4', entityLabel: 'Regional support', actorName: 'Admin user' }],
      system: user.role === 'SUPER_ADMIN'
        ? { workersNeedingAttention: [], failedEmails: 2, backup: { alert: false, enabled: true, lastSuccessAt: new Date().toISOString() }, mail: { configured: true, reachable: true } }
        : null,
    }]
  if (path === '/admin/approvals' && request.method === 'GET')
    return [200, { items: adminApprovals, total: adminApprovals.length, page: 1, pageSize: 20 }]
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
    if (directoryPageSize) pageUrl.searchParams.set('pageSize', String(directoryPageSize))
    return [200, numberedFixture(accounts, pageUrl, false)]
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
  const roleImpact = path.match(/^\/users\/(\d+)\/role-impact$/)
  if (roleImpact) {
    assert.equal(url.searchParams.get('role'), 'EMPLOYEE')
    return [200, { ticketsNoLongerFollowed: followed.get(Number(roleImpact[1])) ?? 0 }]
  }
  const roleChange = path.match(/^\/users\/(\d+)\/role$/)
  if (roleChange) {
    const account = accounts.find(a => a.id === Number(roleChange[1]))
    assert(account.role !== 'SUPER_ADMIN' && body.role !== 'SUPER_ADMIN')
    assert(user.role === 'SUPER_ADMIN' || (account.role !== 'ADMIN' && body.role !== 'ADMIN'))
    const managerlessTeams = teams.filter(t => t.managerIds.length === 1 && t.managerIds[0] === account.id && !t.archivedAt).map(({id,name}) => ({id,name}))
    for (const team of teams) {
      team.managerIds = team.managerIds.filter(id => id !== account.id)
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
    const managerlessTeams = teams.filter(t => t.managerIds.length === 1 && t.managerIds[0] === account.id && !t.archivedAt).map(({id,name}) => ({id,name}))
    account.status = body.status
    if (body.status === 'INACTIVE') {
      for (const team of teams) {
        team.managerIds = team.managerIds.filter(id => id !== account.id)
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
      if (catalog === 'teams' && operation === 'archive') item.managerIds = []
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
    const purpose = url.searchParams.get('purpose'); assert(['member', 'manager'].includes(purpose))
    const search = (url.searchParams.get('search') ?? '').toLowerCase()
    const departmentIds = new Set((url.searchParams.get('departmentIds') ?? '').split(',').filter(Boolean))
    return [200, pageFixture(accounts.filter(a => a.status === 'ACTIVE' && a.activatedAt && a.displayName.toLowerCase().includes(search) && (purpose !== 'member' || !departmentIds.size || departmentIds.has(String(a.department?.id))) && (purpose === 'manager' ? a.role === 'MANAGER' && !team.managerIds.includes(a.id) : a.role === 'AGENT' && !team.memberIds.includes(a.id))).map(({id, displayName, department, region}) => ({id, displayName, department: department ? {id: department.id, name: department.name} : null, region: region ? {id: region.id, name: region.name} : null})), url, false)]
  }
  if (path === '/organization/teams') {
    if (request.method === 'GET') return [200, teams.map(viewTeam)]
    assert(body.scope === 'GLOBAL' ? !('regionId' in body) : body.regionId > 0)
    const t = {
      id: teams.length + 1,
      name: body.name,
      scope: body.scope,
      regionId: body.regionId ?? null,
      managerIds: [],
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
    /^\/organization\/teams\/(\d+)\/(members|managers)\/(\d+)$/,
  )
  if (assignment) {
    const t = teams.find((t) => t.id === Number(assignment[1])),
      id = Number(assignment[3])
    assert(t)
    if (request.method === 'DELETE') {
      if (assignment[2] === 'managers' && !t.managerIds.includes(id)) return [409, { message: "This person doesn't manage this team" }]
      const key = assignment[2] === 'members' ? 'memberIds' : 'managerIds'
      t[key] = t[key].filter((person) => person !== id)
      return [200, { message: 'Removed' }]
    }
    const account = accounts.find((a) => a.id === id)
    assert.equal(account.status, 'ACTIVE')
    assert.equal(
      account.role,
      assignment[2] === 'managers' ? 'MANAGER' : 'AGENT',
    )
    if (assignment[2] === 'members') {
      assert(!t.memberIds.includes(id))
      t.memberIds.push(id)
    } else {
      if (t.managerIds.includes(id)) return [409, { message: 'This manager already manages this team' }]
      t.managerIds.push(id)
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
// While a modal dialog is open the page behind it is inert: look inside the dialog.
async function click(text) {
  await until(() => evaluate(`[...(document.querySelector('dialog[open]') ?? document).querySelectorAll('button,a')].some(el => el.textContent.trim() === ${JSON.stringify(text)} && !el.disabled)`), `ready: ${text}`)
  await evaluate(
    `(() => { const el = [...(document.querySelector('dialog[open]') ?? document).querySelectorAll('button,a')].find(el => el.textContent.trim() === ${JSON.stringify(text)} && !el.disabled); if (!el) throw Error('Missing or disabled: ' + ${JSON.stringify(text)}); const popover=el.closest('[popover]'); if(popover && !popover.matches(':popover-open')) popover.previousElementSibling.click(); el.click(); })()`,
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
    if (data.method === 'Page.javascriptDialogOpening')
      void send('Page.handleJavaScriptDialog', { accept: true })
    if (data.method === 'Fetch.requestPaused') {
      const { requestId, request } = data.params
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
        if (closing) return
        if (await droppedRequests.wasDropped(data.params, error)) return
        browserErrors.push(`${request.method} ${request.url}: ${error}`)
        await send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {})
      }
    }
  })
  await send('Network.enable')
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Fetch.enable', {
    patterns: [{ urlPattern: 'http://localhost:8000/*' }, ...(process.argv.includes('--loading-feedback') ? [{ urlPattern: 'http://127.0.0.1:3000/assets/UsersPage-*.js' }] : [])],
  })
  if (process.argv.includes('--visual-stabilization')) {
    teams.push({ id: 1, name: 'Regional help', scope: 'REGION', regionId: 1, managerIds: [], memberIds: [4] })
    configuration.categories.push({ id: 1, name: 'Network', archivedAt: null })
    await administrationVisual({ send, until, evaluate, navigate, waitText, click, fill, browserErrors, setUser: role => { user = { ...user, role } } })
  } else if (process.argv.includes('--loading-feedback')) {
    await loadingFeedbackChecks({ send, navigate, click, fill, evaluate, waitText, until, requests,
      delayList: () => { directoryDelay = 1800 },
      failMutation: () => { rejectMutation = true; failureCode = 400 },
      failMail: () => { creationMailFailure = true },
      failLoad: value => { failure = value },
    })
    await droppedRequestsSettled()
    assert.deepEqual(browserErrors, [])
  } else if (process.argv.includes('--shell-profile')) {
    await shellProfileChecks({ send, navigate, evaluate, click, waitText, until,
      setUser: value => { user = { ...user, ...value } },
      setSession: value => { securitySession = value },
    })
    await droppedRequestsSettled()
    assert.deepEqual(browserErrors, [])
    console.log('PASS: shell/profile mode has no runtime/console errors')
  } else if (process.argv.includes('--administration-refinement')) {
    await administrationRefinementChecks({ teams, navigate, click, fill, evaluate, waitText, until, send,
      failNext: message => { refinementFailure = message },
    })
    await droppedRequestsSettled()
    assert.deepEqual(browserErrors, [])
  } else if (process.argv.includes('--lifecycle-ux')) {
    await lifecycleUxChecks({ accounts, catalogs, specialtyLinks, navigate, click, fill, evaluate, waitText, until, send, requests })
    await droppedRequestsSettled()
    assert.deepEqual(browserErrors, [])
  } else if (process.argv.includes('--phone')) {
    await phoneBrowserChecks({ navigate, waitText, evaluate, fill, send, until })
    await droppedRequestsSettled()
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
    await droppedRequestsSettled()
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
    await droppedRequestsSettled()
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
    await waitText('Create the super admin')
    await navigate(`/activate#token=${securityMail.at(-1).token}`)
    await waitText('Activate your account')
    assert.equal(await evaluate('location.hash'), '')
    await fill('#new-password', 'ChosenPassword123!')
    await fill('#confirm-password', 'ChosenPassword123!')
    await click('Save password')
    await waitText('Your password is saved. You can sign in now.')
    assert.equal(securitySession, false)
    await click('Sign in')
    await waitText('Use your company email and password.')
    await waitText('Forgot password?')
    await navigate('/setup')
    await waitText('Setup is complete')
    await click('Back to sign in')
    await waitText('Use your company email and password.')
    await fill('input[name="email"]', 'corrected@example.test')
    await fill('input[name="password"]', 'ChosenPassword123!')
    await click('Sign in')
    await waitText('People and configuration at a glance.')
    await droppedRequestsSettled()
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
  // Submits the open dialog with its action button ("Confirm", "Create account", "Save changes").
  const confirm = async () => {
    await until(() => evaluate('!!document.querySelector("dialog[open] button[type=submit]:not(:disabled)")'), 'dialog action ready')
    await evaluate('document.querySelector("dialog[open] button[type=submit]").click()')
    await until(
      () => evaluate('!document.querySelector("dialog")'),
      'mutation finished',
    )
  }
  // The archived home Region shows as its name plus a neutral "Archived" badge.
  const waitArchivedRegion = () => until(() => evaluate(`[...document.querySelectorAll('[data-account-id] td')].some(td => td.textContent === 'BeirutArchived' && td.querySelector('[data-slot=badge]')?.textContent === 'Archived')`), 'archived region badge')
  const rowClick = async (id, text) => {
    await until(
      () => evaluate(`[...(document.querySelector('[data-account-id="${id}"]')?.querySelectorAll('button') ?? [])].some(el=>el.textContent===${JSON.stringify(text)})`),
      `${text} offered for account ${id}`,
    )
    await evaluate(
      `(() => {const el=[...document.querySelector('[data-account-id="${id}"]').querySelectorAll('button')].find(el=>el.textContent===${JSON.stringify(text)});if(!el)throw Error('Missing account action');el.click()})()`,
    )
    await until(
      () => evaluate('!!document.querySelector("dialog")'),
      'account dialog',
    )
  }
  const removeSpecialty = async () => {
    const button = `document.querySelector('.specialty-links [aria-label^="Remove "]')`
    await until(() => evaluate(`!!${button}`), 'a specialty to remove')
    await evaluate(`${button}.click()`)
    await until(() => evaluate('!!document.querySelector("dialog[open]")'), 'remove dialog')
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
    teams.push({id:1,name:'Regional help',scope:'REGION',regionId:1,managerIds: [],memberIds:[4]})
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
    await click('Import'); await waitText('Drop a file here or choose a file')
    const pickImport = (name, size) => evaluate(`(() => { const el = document.querySelector('dialog input[type=file]'); const t = new DataTransfer(); t.items.add(new File([new Uint8Array(${size})], ${JSON.stringify(name)}, { type: 'text/csv' })); el.files = t.files; el.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    const importNext = () => evaluate(`[...document.querySelectorAll('dialog button')].find(el => el.textContent.trim() === 'Next').disabled`)
    assert(await evaluate(`document.querySelector('dialog input[type=file]').hidden && !document.querySelector('dialog input[type=file]').multiple`), 'import takes one hidden file input')
    assert.equal(await importNext(), true)
    await pickImport('people.csv', 64); await waitText('1 file selected: people.csv')
    assert.equal(await importNext(), false, 'a valid file enables Next')
    await pickImport('huge.csv', 5 * 1024 * 1024 + 1); await waitText('huge.csv is larger than 5 MB.')
    assert.equal(await importNext(), true, 'an oversized file clears the choice')
    await pickImport('people.csv', 64); await waitText('1 file selected: people.csv')
    assert(!await evaluate(`document.body.textContent.includes('huge.csv is larger than 5 MB.')`), 'a valid choice clears the error')
    await evaluate(`document.querySelector('[aria-label="Remove people.csv"]').click()`); await waitText('No file selected')
    assert.equal(await importNext(), true, 'removing the file disables Next')
    await evaluate(`[...document.querySelectorAll('dialog button')].find(el => el.textContent.trim() === 'Cancel').click()`)
    await until(() => evaluate(`!document.querySelector('dialog[open]')`), 'import closed')
    await createUser('EMPLOYEE', 'identity')
    assert.equal(mutations.at(-1).body.displayName, 'identity-employee')
    assert.equal(mutations.at(-1).body.jobTitle, 'Analyst')
    await rowClick(3,'Edit account'); await until(()=>evaluate(`!!document.querySelector('[aria-label="Home Region"]')`),'metadata choices')
    await fill('[aria-label="Account display name"]','Eve Example'); await fill('[aria-label="Account job title"]','Director'); await confirm(); await waitText('Eve Example')
    await rowClick(3,'Change role'); await waitText('They’re signed out and must sign in again.')
    assert.deepEqual(await evaluate(`[...document.querySelector('[aria-label="New role"]').options].map(o=>o.value).filter(Boolean)`), ['MANAGER','AGENT'])
    await fill('[aria-label="New role"]','AGENT'); await confirm()
    specialtyLinks.set('agents/4',[1])
    await rowClick(4,'Change role'); await waitText('They leave their teams.')
    await fill('[aria-label="New role"]','EMPLOYEE'); await confirm()
    await evaluate(`{const b=[...document.querySelector('[data-account-id="4"]').querySelectorAll('button')].find(b=>b.textContent.trim()==='Manage specialties');b.click()}`)
    await waitText('Networking')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Add specialty').disabled`))
    await removeSpecialty(); await confirm(); await waitText('No specialties yet')
    teams.push({id:1,name:'Regional help',scope:'REGION',regionId:1,managerIds: [6],memberIds:[]},{id:2,name:'Global help',scope:'GLOBAL',regionId:null,managerIds: [6],memberIds:[]})
    await rowClick(6,'Change role'); await waitText('The tickets stay with those teams.')
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    await fill('[aria-label="New role"]','AGENT'); await confirm(); await waitText('These teams have no manager now')
    await click('Show teams without a manager')
    await waitText('2 teams without a manager'); await waitText('Regional help'); await waitText('Global help')
    teams[1].managerIds = [6]; await revalidatePage(evaluate)
    await waitText('1 team without a manager'); await absent('Global help')
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    await navigate('/tickets'); await waitText('Own support request')
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    accounts.find(a=>a.id===6).role = 'MANAGER'; teams[0].managerIds = [6]; teams[1].managerIds = [6, 4]
    await navigate('/admin/accounts'); await waitText('Manager Sara')
    await rowClick(6,'Deactivate'); await confirm(); await waitText('This team has no manager now')
    assert.deepEqual(teams.map(t => t.managerIds), [[], [4]])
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
    await waitArchivedRegion()
    for (const id of [1, 2]) assert.equal(await evaluate(`[...document.querySelector('[data-account-id="${id}"]').querySelectorAll('button')].some(b=>b.textContent==='Edit account')`), false)
    for (const id of [3,4,5,6,7]) assert.equal(await evaluate(`[...document.querySelector('[data-account-id="${id}"]').querySelectorAll('button')].some(b=>b.textContent==='Edit account')`), true)
    catalogDelay = 600
    await rowClick(3, 'Edit account')
    await waitText('Loading')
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
    await waitText('renamed.employee'); await waitArchivedRegion()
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
      await click('Save'); await until(() => evaluate('!!document.querySelector("[role=alert]")'), 'metadata error')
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
    await droppedRequestsSettled()
    assert.deepEqual(browserErrors, [])
    console.log('PASS: focused account metadata authority, fields/clearing, archived retention, active choices, immutable email/role, duplicate submission, 400/404/409 and mobile')
  } else if (process.argv.includes('--team-coverage')) {
    catalogs.regions.push({id: 2, name: 'Tripoli'}, {id: 3, name: 'Archived region', archivedAt: new Date().toISOString()})
    teams.push({id: 1, name: 'Network', scope: 'REGION', regionId: 1, managerIds: [6], memberIds: [4]})
    await navigate('/admin/organization/teams/1')
    await waitText('Regional · Beirut')
    await action('Change coverage')
    await waitText('Tickets it already has stay with it.')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Team region"]').options.length`), 3)
    await fill('[aria-label="Team region"]', '2')
    await confirm()
    await waitText('Regional · Tripoli')
    await action('Change coverage')
    await fill('[aria-label="Team coverage"]', 'GLOBAL')
    assert.equal(await evaluate(`!!document.querySelector('[aria-label="Team region"]')`), false)
    await waitText('Gets new tickets when no regional team fits.')
    await fill('[aria-label="Team coverage"]', 'REGION')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Team region"]').value`), '')
    await fill('[aria-label="Team coverage"]', 'GLOBAL')
    const before = mutations.length
    await evaluate(`(() => {const f = document.querySelector('dialog form'); f.requestSubmit(); f.requestSubmit()})()`)
    await until(() => evaluate('!document.querySelector("dialog")'), 'saved')
    assert.equal(mutations.length, before + 1)
    await waitText('Global · All regions')
    assert.equal(teams[0].regionId, null)
    for (const code of [400,404,409]) {
      await action('Change coverage')
      failureCode = code; rejectMutation = true
      await submitDialog(evaluate)
      await until(() => evaluate('!!document.querySelector("[role=alert]")'), 'coverage error')
      rejectMutation = false
      await click(code === 400 ? 'Cancel' : 'Reload administration')
      await waitText('Global · All regions')
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    await action('Change coverage')
    await fill('[aria-label="Team coverage"]', 'REGION')
    await waitText('Gets new tickets of this region first.')
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    await fill('[aria-label="Team region"]', '1')
    await confirm()
    await waitText('Regional · Beirut')
    assert.deepEqual(teams[0].memberIds, [4]); assert.deepEqual(teams[0].managerIds, [6])
    teams[0].archivedAt = new Date().toISOString(); catalogs.regions[0].archivedAt = new Date().toISOString()
    await revalidatePage(evaluate); await waitText('Archived')
    await action('Change coverage')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Team region"]').value`), '')
    assert.equal(await evaluate(`document.querySelector('[aria-label="Team region"]').options.length`), 2)
    await fill('[aria-label="Team coverage"]', 'GLOBAL'); await confirm()
    await waitText('Global · All regions'); await waitText('Archived')
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    await droppedRequestsSettled()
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
    await action('Create category'); await fill('[aria-label="Configuration name"]', 'Duplicate'); await submitDialog(evaluate); await waitText('Data changed concurrently')
    await click('Reload administration'); await waitText('Renamed category')
    failure = true; await revalidatePage(evaluate); await waitText('temporarily unavailable'); failure = false; await click('Try again'); await waitText('Renamed category')
    teams.push({ id: 1, name: 'Specialty team', scope: 'GLOBAL', regionId: null, managerIds: [], memberIds: [4] })
    catalogs.specialties.push({ id: 2, name: 'Archived specialty', archivedAt: new Date().toISOString() })
    await navigate('/admin/organization/teams/1'); await waitText('Specialty team')
    await action('Add specialty')
    assert(!(await evaluate(`document.querySelector('[aria-label="Specialty"]').textContent.includes('Archived specialty')`)))
    await fill('[aria-label="Specialty"]', '1'); await confirm(); await waitText('Networking')
    await removeSpecialty(); await confirm(); await waitText('No specialties yet')
    await action('Remove from team'); await waitText('Their open tickets in this team go back to New'); rejectMutation = true; await submitDialog(evaluate); await waitText('Data changed concurrently'); await click('Reload administration'); await waitText('Agent Ali')
    await action('Remove from team'); await confirm(); await waitText('No members yet')
    teams[0].archivedAt = new Date().toISOString(); specialtyLinks.set('teams/1', [2])
    await revalidatePage(evaluate); await waitText('Archived specialty')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(el=>el.textContent==='Add specialty').disabled`))
    await removeSpecialty(); await confirm()
    accounts.find(a => a.id === 4).activatedAt = new Date().toISOString()
    await navigate('/admin/accounts'); await waitText('Agent Ali')
    await evaluate(`(() => { const row = document.querySelector('[data-account-id="4"]'); row.querySelector('.action-menu-trigger').click(); [...row.querySelectorAll('button')].find(button => button.textContent.trim() === 'Manage specialties').click() })()`)
    await waitText('Add specialty'); await action('Add specialty'); await fill('[aria-label="Specialty"]', '1'); await confirm(); await waitText('Networking')
    await removeSpecialty(); await confirm(); await waitText('No specialties yet')
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    for (const [path, content] of [['/admin/accounts', 'Agent Ali'], ['/admin/ticket-configuration', 'Renamed category'], ['/admin/organization/teams/1', 'Specialty team']]) {
      await navigate(path); await waitText(content)
      assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), path)
    }
    console.log('PASS: configuration lifecycles, empty/error/conflict/pending, specialty links, member confirmation/errors, mobile and admin ticket isolation')
  } else if (process.argv.includes('--organization-maintenance')) {
    teams.push({ id: 1, name: 'Regional support', scope: 'REGION', regionId: 1, managerIds: [6], memberIds: [4] })
    await navigate('/admin/organization')
    await waitText('Regional support')
    await click('Regions')
    await action('Archive')
    await submitDialog(evaluate)
    await waitText("Archive the region's active teams first.")
    assert.equal(await evaluate(`document.querySelector('dialog[open] button[type=submit]').disabled`), false)
    await absent('Reload administration')
    await click('Cancel')
    await click('Teams')
    await action('Archive')
    await until(() => evaluate(`document.querySelector('dialog[open] button[type=submit]')?.textContent === 'Archive team'`), 'archiving asks first')
    await click('Cancel')
    assert.equal(teams[0].archivedAt, undefined)
    for (const tab of ['Teams', 'Regions', 'Departments', 'Specialties']) {
      await click(tab)
      await action('Rename')
      await fill('[aria-label="Organization name"]', '   ')
      assert(await evaluate(`document.querySelector('dialog[open] button[type=submit]').disabled`))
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
    assert.deepEqual(teams[0].managerIds, [])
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
      await waitText('It can be picked again.')
      assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
      await confirm()
      await waitText('Active')
    }
    await click('Archived Teams')
    await waitText('Members')
    await waitText('No manager yet.')
    assert.deepEqual(teams[0].managerIds, [])
    assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
    await droppedRequestsSettled()
    assert.deepEqual(browserErrors, [])
    console.log('PASS: focused organization rename/archive/reactivate, archived rename/labels, Region 409, confirmation/cancel, duplicate submission, active-only Region selector, retained membership, cleared responsibility, mobile and admin ticket isolation')
  } else {
  await navigate('/admin')
  await until(() => evaluate("document.querySelector('h1')?.textContent === 'Administration'"), 'administration heading')
  // Administration areas live in the sidebar only; the home page no longer repeats them.
  assert.equal(await evaluate("document.querySelector('main [aria-label=\"Administration areas\"]')"), null)
  await evaluate("document.querySelector('[aria-label=\"Main navigation\"] a[href=\"/admin/accounts\"]').click()")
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
      `[...document.querySelector('[data-account-id="2"]').querySelectorAll('button')].some(b => b.textContent === 'Edit account')`,
    )),
  )
  assert(
    !(await evaluate(
      `[...document.querySelector('[data-account-id="1"]').querySelectorAll('button')].some(b => b.textContent === 'Edit account')`,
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
      `document.querySelector('dialog[open] button[type=submit]').textContent === 'Create account' && document.querySelector('dialog[open] button[type=submit]').disabled`,
    ),
  )
  await click('Cancel')
  for (const role of ['EMPLOYEE', 'AGENT', 'MANAGER'])
    await createUser(role, 'admin-created')
  await rowClick(3, 'Deactivate')
  await waitText('They’re signed out everywhere and can’t sign in until you activate the account again.')
  await waitText('Unused activation and reset links stop working.')
  await waitText('Nobody is picked as a replacement.')
  await confirm()
  assert.equal(accounts[2].status, 'INACTIVE')
  await rowClick(3, 'Activate')
  await until(() => evaluate(`document.querySelector('dialog[open] button[type=submit]')?.textContent === 'Activate'`), 'activation asks first')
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
  accounts.find((a) => a.id === 4).lockedAt = new Date().toISOString()
  await navigate('/admin/accounts')
  await until(() => evaluate(`document.querySelector('[data-account-id="4"] .account-locked')?.textContent === 'Locked'`), 'locked badge')
  await rowClick(4, 'Unlock account')
  await waitText('Unlock Agent Ali’s account?')
  await waitText('it also unlocks the account.')
  await click('Cancel')
  await until(() => evaluate(`!document.querySelector('dialog')`), 'unlock dialog closed')
  await evaluate(`document.querySelector('[data-filter="Account role filter"]').click()`)
  await until(() => evaluate(`!!document.querySelector('[data-slot=popover-content]')`), 'a filter opens after a dialog closes')
  await evaluate(`document.querySelector('[data-filter="Account role filter"]').click()`)
  await until(() => evaluate(`!document.querySelector('[data-slot=popover-content]')`), 'the filter closes')
  await rowClick(4, 'Unlock account')
  await waitText('Unlock Agent Ali’s account?')
  assert(accounts.find((a) => a.id === 4).lockedAt, 'nothing is unlocked before confirming')
  await confirm()
  await until(() => evaluate(`!!document.querySelector('[data-account-id="4"]') && !document.querySelector('[data-account-id="4"] .account-locked')`), 'the badge goes after unlocking')
  await absent('Delete user')
  console.log(
    'PASS: ADMIN account creation matrix, safe directory labels, lifecycle confirmations, no privileged/deletion controls',
  )
  await navigate('/admin/organization')
  await waitText('No teams yet')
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
      `document.querySelector('dialog[open] button[type=submit]').disabled`,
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
  await waitText('Members')
  await waitText('Regional · Beirut')
  const extraIds = new Set(Array.from({length: 30}, (_, i) => 9000 + i))
  accounts.push(...[...extraIds].map(id => ({ id, displayName: `Candidate ${id}`, role: 'AGENT', status: 'ACTIVE', activatedAt: '2026-01-01T00:00:00Z' })))
  await action('Add members')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length === 20`), 'bounded initial Agent page without search')
  assert(!await evaluate(`document.querySelector('.people-picker').textContent.includes('Unassigned') || document.querySelector('.people-picker').textContent.includes('Manager Sara')`))
  await click('Load more')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length > 20`), 'candidate continuation')
  await fill('.people-picker input[type="search"]', 'Agent Ali')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length === 1`), 'candidate search narrows')
  await fill('.people-picker input[type="search"]', 'No matching Agent')
  await waitText('No one matches')
  await fill('.people-picker input[type="search"]', '')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length === 20`), 'cleared search restores first bounded page')
  await evaluate(`document.querySelector('.people-result input').focus()`)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
  assert(await evaluate(`!!document.querySelector('.people-result input:checked') && !!document.activeElement.closest('dialog')`))
  await click('Cancel')
  for (let i=accounts.length-1;i>=0;i--) if (extraIds.has(accounts[i].id)) accounts.splice(i,1)
  await waitText('Team specialties')
  await waitText('This doesn’t change anyone’s own specialties.')
  console.log('PASS: immediate bounded Agents, load more, search/empty, native keyboard selection and separate Team specialty explanation')
  accounts.find(a => a.id === 4).region = { id: 1, name: 'Beirut' }
  const supportDepartment = { id: catalogs.departments.length + 1, name: 'Support' }
  catalogs.departments.push(supportDepartment)
  accounts.find(a => a.id === 4).department = catalogs.departments[0]
  accounts.find(a => a.id === 5).department = supportDepartment
  specialtyLinks.set('agents/4', [1])
  await action('Add members')
  await absent('Inactive agent')
  await fill('.people-picker', '4')
  await confirm()
  await waitText('Agent Ali')
  await action('Add members')
  await fill('.people-picker', '5')
  await confirm()
  await waitText('Agent Maya')
  assert.deepEqual(
    await evaluate(`[...document.querySelectorAll('.team-members-table thead th')].map(cell => cell.textContent.trim())`),
    ['Member', 'Email', 'Specialties', 'Region', 'Department', 'Actions'],
  )
  assert.equal(
    await evaluate(`getComputedStyle(document.querySelector('.team-members-table tbody tr')).display`),
    'table-row',
  )
  await send('Emulation.setDeviceMetricsOverride', { width: 820, height: 1050, deviceScaleFactor: 1, mobile: false })
  const memberToolbarLayout = await evaluate(`(() => {
    const search = document.querySelector('.team-member-search').getBoundingClientRect()
    const filters = [...document.querySelectorAll('.team-member-toolbar [data-filter]')]
      .map(filter => filter.getBoundingClientRect())
    return {
      searchWidth: search.width,
      searchBottom: search.bottom,
      filtersTop: filters.map(filter => filter.top),
    }
  })()`)
  assert(memberToolbarLayout.searchWidth >= 280)
  assert(memberToolbarLayout.filtersTop.every(top => top === memberToolbarLayout.filtersTop[0]))
  assert(memberToolbarLayout.filtersTop[0] < memberToolbarLayout.searchBottom, 'search and filters share one row')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false })
  const aliRow = () =>
    evaluate(`[...document.querySelectorAll('.team-members-table tbody tr')]
      .find(row => row.textContent.includes('Agent Ali'))?.textContent ?? ''`)
  assert((await aliRow()).includes('ali@example.test'))
  assert((await aliRow()).includes('Networking'))
  assert((await aliRow()).includes('Beirut'))
  assert((await aliRow()).includes('Operations'))
  assert(!(await aliRow()).includes('AGENT'))
  const memberOptions = { 'Member specialties': 'Networking', 'Member regions': 'Beirut', 'Member departments': 'Operations' }
  const toggleMemberFilter = async label => {
    const chosen = await checkedFilterOptions(evaluate, label)
    await setMultiSelectFilter(evaluate, label, chosen.length ? '' : memberOptions[label])
  }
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
  assert(!/lead/i.test(await evaluate(`document.querySelector('main').textContent`)), 'a team has no lead')
  accounts.push({ id: 800, displayName: 'Mona Haddad', email: 'mona@example.test', role: 'MANAGER', status: 'ACTIVE', activatedAt: '2026-01-01T00:00:00Z', region: null, department: null })
  const managerNames = () => evaluate(`[...document.querySelectorAll('.team-managers-list li')].map(row => row.querySelector('.flex-1').textContent)`)
  const dialogWidth = () => evaluate(`Math.round(document.querySelector('dialog[open]').getBoundingClientRect().width)`)
  await waitText('No manager yet. Any manager can set priorities and decline tickets of this team.')
  await action('Add manager')
  assert.equal(await dialogWidth(), 520)
  await waitText('Managers are told about the team’s new and late tickets.')
  await fill('.people-picker', '6')
  await confirm()
  await until(async () => (await managerNames()).join() === 'Manager Sara', 'first manager listed')
  await absent('No manager yet.')
  await action('Add manager')
  await until(() => evaluate(`!!document.querySelector('.people-picker input[value="800"]')`), 'other managers offered')
  assert.equal(await evaluate(`!!document.querySelector('.people-picker input[value="6"]')`), false, 'someone who manages the team is not offered again')
  await fill('.people-picker', '800')
  teams[0].managerIds.push(800)
  await submitDialog(evaluate)
  await waitText('This manager already manages this team')
  await click('Reload administration')
  await until(async () => (await managerNames()).join() === 'Manager Sara,Mona Haddad', 'both managers listed')
  await action('Remove Mona Haddad as manager')
  await waitText('Remove Mona Haddad as manager of Regional support?')
  assert.equal(await dialogWidth(), 440)
  assert(!(await evaluate(`document.querySelector('dialog[open]').textContent`)).includes('The team then has no manager.'))
  await click('Cancel')
  assert.deepEqual(teams[0].managerIds, [6, 800])
  await navigate('/admin/organization')
  await waitText('Regional support')
  assert.deepEqual(
    await evaluate(`[...document.querySelectorAll('thead th')].map(cell => cell.textContent.trim())`),
    ['Team', 'Managers', 'Status', 'Actions'],
  )
  const managersCell = `[...document.querySelectorAll('.team-row')].find(row => row.textContent.includes('Regional support')).children[1]`
  assert.equal(await evaluate(`${managersCell}.querySelector('.team-managers').title`), 'Manager Sara, Mona Haddad')
  assert.equal(await evaluate(`${managersCell}.querySelector('.sr-only').textContent`), 'Manager Sara, Mona Haddad')
  assert((await evaluate(`${managersCell}.querySelector('.team-managers').textContent`)).endsWith('Manager Sara+1'))
  assert(await evaluate(`[...document.querySelectorAll('.team-row.needs-manager')].some(row => row.textContent.includes('Global support') && row.textContent.includes('No manager'))`))
  await navigate('/admin')
  await waitText('1 team without a manager')
  assert.equal(await evaluate(`[...document.querySelectorAll('.attention-list a')].find(a => a.textContent.includes('without a manager')).getAttribute('href')`), '/admin/organization?needsManager=true')
  await navigate('/admin/organization/teams/2')
  await waitText('Global · All regions')
  await action('Add members')
  await setMultiSelectFilter(evaluate, 'Department', 'Support')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length === 1`), 'department filter narrows add-member candidates')
  assert(await evaluate(`document.querySelector('.people-result').textContent.includes('Agent Maya')`))
  assert(await evaluate(`document.querySelector('.people-result').textContent.includes('Support')`))
  await setMultiSelectFilter(evaluate, 'Department')
  await until(() => evaluate(`document.querySelectorAll('.people-result').length > 1`), 'cleared department filter restores add-member candidates')
  const [withRegion, withoutRegion] = [true, false].map((has) => accounts.filter((account) => account.role === 'AGENT' && !!account.region === has).map((account) => ({
    id: account.id,
    detail: [account.department?.name, account.region?.name].filter(Boolean).join(' · ') || 'No department',
  })))
  const details = await evaluate(`Object.fromEntries([...document.querySelectorAll('.people-result')].map((row) => [row.querySelector('input').value, row.querySelector('.text-caption')?.textContent]))`)
  for (const people of [withRegion, withoutRegion]) {
    const shown = people.filter((person) => details[person.id] !== undefined)
    assert(shown.length > 0, 'people with and without a region are both listed')
    for (const person of shown) assert.equal(details[person.id], person.detail, 'department and region under the name')
  }
  await fill('.people-picker', '4')
  await confirm()
  await waitText('Agent Ali')
  await action('Add manager')
  await fill('.people-picker', '6')
  await confirm()
  await until(async () => (await managerNames()).join() === 'Manager Sara', 'the same person manages two teams')
  assert.deepEqual(teams.map((team) => team.managerIds), [[6, 800], [6]])
  await action('Remove Manager Sara as manager')
  await waitText('The team then has no manager.')
  await confirm()
  await waitText('No manager yet.')
  assert.deepEqual(teams[1].managerIds, [])
  await navigate('/admin/organization/teams/1')
  await waitText('Regional support')
  await evaluate(
    `[...document.querySelectorAll('.admin-row')].find(row=>row.textContent.includes('Agent Ali')).querySelector('[data-slot=action-menu-item]').click()`,
  )
  await confirm()
  assert.deepEqual(teams[0].memberIds, [5])
  await action('Remove Manager Sara as manager')
  await confirm()
  assert.deepEqual(teams[0].managerIds, [800])
  await action('Remove Mona Haddad as manager')
  await confirm()
  assert.deepEqual(teams[0].managerIds, [])
  console.log(
    'PASS: all exposed catalog/team creation, coverage, multiple memberships, several managers per team, add/remove/conflict, managers column and attention card',
  )
  await action('Add members')
  await fill('.people-picker', '4')
  rejectMutation = true
  await click('Add member')
  await waitText('Reload administration')
  assert(
    await evaluate(
      `document.querySelector('dialog[open] button[type=submit]').disabled`,
    ),
  )
  await click('Reload administration')
  await waitText('Regional support')
  for (const code of [403, 404]) {
    await action('Add members')
    await fill('.people-picker', '4')
    failureCode = code
    rejectMutation = true
    await click('Add member')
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
  await waitText('New tickets wait in the Unassigned list until someone gives them a team.')
  await waitText('Kept for later')
  assert(
    await evaluate(
      'document.querySelector(\'[aria-label="Retired category specialties"]\') === null',
    ),
    'archived categories must be read-only',
  )
  // On/off settings are switches: turning it on flips aria-checked before saving.
  assert.equal(await evaluate(`document.querySelector('[role="switch"][aria-label="Automatic routing"]').getAttribute('aria-checked')`), 'false')
  await evaluate(`document.querySelector('[role="switch"][aria-label="Automatic routing"]').click()`)
  await until(() => evaluate(`document.querySelector('[role="switch"][aria-label="Automatic routing"]').getAttribute('aria-checked') === 'true'`), 'routing switch on')
  assert.equal(routingConfiguration.enabled, false, 'the switch alone saves nothing')
  await waitText('Every team that fits gets an equal turn')
  await waitText('fewest open tickets')
  await evaluate(
    'document.querySelector(\'input[value="LEAST_ACTIVE_TICKETS"]\').click()',
  )
  await click('Save routing')
  // QA m28: the in-app dialog, not the browser's confirm().
  await until(() => evaluate(`!!document.querySelector('dialog[open]')?.textContent.includes('Turn on automatic routing?')`), 'routing confirmation dialog')
  await click('Turn on')
  await until(() => routingConfiguration.enabled === true, 'routing enabled')
  assert.equal(routingConfiguration.strategy, 'LEAST_ACTIVE_TICKETS')
  await evaluate(`(() => {
    const network = [...document.querySelectorAll('.ticket-routing-category')]
      .find(section => section.querySelector('h3')?.textContent === 'Network')
    const label = [...network.querySelectorAll('label')]
      .find(item => item.textContent.trim() === 'Desktop Support')
    label.querySelector('input').click()
  })()`)
  await click('Save')
  assert.deepEqual(
    routingConfiguration.categories.find((category) => category.id === 2)
      .specialties.map((specialty) => specialty.id),
    [2],
  )
  await navigate('/admin/ticket-routing')
  await until(() => evaluate(`document.querySelector('[role="switch"][aria-label="Automatic routing"]')?.getAttribute('aria-checked') === 'true'`), 'routing stays on')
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
    await until(() => evaluate(`!!document.querySelector('[aria-label="AI solution suggestions"]')`), 'admin settings page loaded')
    assert(await evaluate(`document.querySelector('[aria-label="AI solution suggestions"]').disabled`), 'AI switches are read-only for admins')
    assert(await evaluate(`document.querySelector('[aria-label="Keyword only"]').matches(':disabled')`), 'search mode is read-only for admins')
    assert(await evaluate(`document.querySelector('[aria-label="Send emails after"]').disabled`), 'email delay is read-only for admins')
    assert(!await evaluate(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Save search limits')`), 'no save for locked settings')
    assert(await evaluate(`document.querySelector('[aria-label="Daily database backup"]').disabled`), 'backup switch is read-only for admins')
    assert(await evaluate(`document.querySelector('[aria-label="Start the backup at"]').disabled`), 'backup time is read-only for admins')
    assert(!await evaluate(`document.querySelector('[aria-label="Require two-step sign-in for agents"]').disabled`), 'admins may require two-step sign-in per role')
    await evaluate(`document.querySelector('[aria-label="Require two-step sign-in for agents"]').click()`)
    await waitText('Require two-step sign-in for agents?')
    await waitText('This signs out 3 agents now.')
    assert.equal(settings.mfaRequiredAgents, false, 'nothing is saved before the confirmation')
    assert.deepEqual(mfaImpactQueries, ['?role=AGENT'])
    await click('Require')
    await until(() => settings.mfaRequiredAgents === true, 'admin required two-step sign-in for agents')
    settings.mfaRequiredAgents = false
    await fill('[aria-label="Flag tickets with no activity after"]', '5')
    await click('Save quiet tickets')
    await absent('Tell the manager about overdue tickets after')
    await waitText('A manager of the ticket’s team can change it.')
    await waitText('When a ticket is late, its team’s managers are told.')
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
    assert(await evaluate(`!!document.querySelector('.attention-list a[href="/admin/accounts?notActivated=true"]')`), 'links to the accounts that are not activated')
    const opened = await evaluate(`(async () => {
      document.body.style.paddingBottom = '3000px'
      window.scrollTo(0, 900)
      const before = window.scrollY
      document.querySelector('.attention-list a[href="/admin/approvals"]').click()
      for (let n = 0; n < 100 && document.querySelector('h1')?.textContent !== 'Waiting approvals'; n++) await new Promise((done) => setTimeout(done, 50))
      await new Promise((done) => setTimeout(done, 100))
      const after = window.scrollY
      document.body.style.paddingBottom = ''
      return [before, after]
    })()`)
    assert.deepEqual(opened, [900, 0], 'a new page opens at the top')
    await until(() => evaluate('location.pathname === "/admin/approvals"'), 'overview links to waiting approvals')
    await waitText('New laptop for Eve')

    // Waiting approvals: skip one; your own request offers no actions.
    assert(await evaluate(`!!document.querySelector('nav a[href="/admin/approvals"]')`), 'admins see Waiting approvals')
    await navigate('/admin/approvals')
    await waitText('New laptop for Eve')
    await waitText('Waiting for an answer')
    await waitText('This is your own request, so you can’t approve or skip it.')
    assert.equal(
      await evaluate(`[...document.querySelectorAll('button')].filter(b => b.textContent === 'Skip approval').length`),
      1,
      'no skip button on your own request',
    )
    await click('Skip approval')
    await waitText('Skip approval?')
    await waitText('#501 · New laptop for Eve')
    assert(await evaluate(`document.querySelector('dialog[open] button[type=submit]').disabled`), 'a reason is required')
    await fill('[aria-label="Reason"]', 'Manager Sara left the company last week.')
    await click('Skip approval')
    await until(() => adminApprovalActions.length === 1, 'admin skipped the approval')
    assert.deepEqual(adminApprovalActions[0], { ticketId: 501, action: 'skip', reason: 'Manager Sara left the company last week.' })
    await until(() => evaluate(`!document.body.textContent.includes('New laptop for Eve')`), 'skipped request leaves the list')

    user = { ...user, role: 'SUPER_ADMIN' }
    // Transfer ownership: needs the admin to have two-step sign-in.
    await navigate('/admin/accounts')
    await waitText('Admin user')
    await click('Transfer ownership')
    await waitText('Make Admin user the super admin?')
    await waitText('Admin user must set up two-step sign-in first.')
    assert(!await evaluate(`[...document.querySelectorAll('dialog[open] form button')].some(b => b.type === 'submit')`), 'no transfer without their two-step sign-in')
    await click('Close')
    accounts[0].mfaEnabled = true
    await navigate('/admin/accounts')
    await waitText('Admin user')
    await click('Transfer ownership')
    await fill('[aria-label="Code from your authenticator app"]', '123456')
    assert(await evaluate(`document.querySelector('dialog[open] button[type=submit]').disabled`), 'password is required')
    await fill('input[type="password"]', 'Root-password-1!')
    await click('Make super admin')
    await until(() => ownershipTransfers.length === 1, 'ownership transferred')
    assert.deepEqual(ownershipTransfers[0], { id: 1, password: 'Root-password-1!', code: '123456' })
    delete accounts[0].mfaEnabled

    await navigate('/admin/settings')
    await waitText('System settings')
    // The page loads on first visit; the nav already says "System settings".
    await until(() => evaluate(`!!document.querySelector('[aria-label="AI solution suggestions"]')`), 'settings page loaded')
    assert(await evaluate(`document.querySelector('[aria-label="Assistant chat"]').getAttribute('aria-checked') === 'false'`))
    await evaluate(`document.querySelector('[aria-label="Assistant chat"]').click()`)
    await waitText('The change applies right away.')
    assert.equal(settings.aiAgent, true)
    await until(() => evaluate(`!!document.querySelector('header [aria-label*="ssistant"], header button[title*="ssistant"]') || [...document.querySelectorAll('header button')].some(b => /assistant/i.test(b.textContent))`), 'the Assistant button appears without a reload')
    await evaluate(`document.querySelector('[aria-label="Keyword only"]').click()`)
    await until(() => settings.helpSearchMode === 'KEYWORD', 'search mode saved')
    await fill('form[aria-label="Company email domains"] input', '@Example.test, example.org')
    await click('Save company domains')
    await until(() => settings.allowedEmailDomains?.length === 2, 'company domains saved')
    assert.deepEqual(settings.allowedEmailDomains, ['example.test', 'example.org'])
    await fill('[aria-label="New AI searches per person"]', '0.5')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Save search limits').disabled`), 'fractions rejected')
    await fill('[aria-label="New AI searches per person"]', '30')
    await click('Save search limits')
    await until(() => settings.helpSearchHourlyLimit === 30, 'limit saved')
    const settingProblem = (label) => evaluate(`(() => { const input = document.querySelector(${JSON.stringify(`[aria-label='${label}']`)}); return document.getElementById(input.getAttribute('aria-describedby'))?.textContent ?? '' })()`)
    const cannotSave = (name) => evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(name)}).disabled`)
    for (const [label, value, problem] of [
      ['Warn before closing', '37', 'At most half of "Close resolved tickets after": 36 or less.'],
      ['Warn before closing', '-1', 'Enter a whole number from 1 to 8,760.'],
      ['Warn before closing', '24', ''],
      ['Close resolved tickets after', '1', 'Enter a whole number from 2 to 8,760.'],
      ['Close resolved tickets after', '72', ''],
      ['Close tickets with no requester reply after', '1', 'Enter 0 to turn this off, or a whole number from 2 to 8,760.'],
      ['Close tickets with no requester reply after', '168', ''],
      ['Reminders per wait', '-2', 'Enter a whole number from 0 to 10.'],
      ['Reminders per wait', '2', ''],
    ]) {
      await fill(`[aria-label="${label}"]`, value)
      await until(async () => (await settingProblem(label)) === problem, `${label} = ${value}: ${problem || 'no message'}`)
      assert(await cannotSave('Save closing and reminders'), `${label} = ${value} cannot be saved`)
    }
    await fill('[aria-label="Close tickets with no requester reply after"]', '40')
    await until(async () => (await settingProblem('Warn before closing')) === 'At most half of "Close tickets with no requester reply after": 20 or less.', 'half of no-reply closing')
    await fill('[aria-label="Close tickets with no requester reply after"]', '0')
    await until(async () => (await settingProblem('Warn before closing')) === '', 'no-reply closing off is ignored')
    assert.equal(await cannotSave('Save closing and reminders'), false)
    await fill('[aria-label="Close tickets with no requester reply after"]', '168')
    await fill('[aria-label="Most tickets in one export"]', '0')
    await until(async () => (await settingProblem('Most tickets in one export')) === 'Enter a whole number from 100 to 100,000.', 'export limit message')
    assert(await cannotSave('Save export limit'), 'export limit 0 cannot be saved')
    await evaluate(`document.querySelector('[aria-label="Settings sections"] a[href$="#response-target-settings"]').click()`)
    await until(() => evaluate(`document.querySelector('[aria-label="High resolution target in hours"]').getClientRects().length > 0`), 'response targets shown')
    const { nodes } = await send('Accessibility.getFullAXTree')
    assert(nodes.some((node) => node.role?.value === 'checkbox' && node.name?.value === 'Critical tickets count around the clock (nights and weekends too)'), 'around the clock checkbox has a name')
    console.log('PASS: invalid settings say what is wrong and the around the clock checkbox has a name')
    await fill('[aria-label="Close resolved tickets after"]', '48')
    await click('Save closing and reminders')
    await until(() => settings.autoCloseAfterHours === 48, 'timing saved')
    assert.equal(settings.waitingReminderMax, 2, 'only changed fields are sent')
    // QA m13: resolution shorter than first response is flagged, not saved.
    await fill('[aria-label="High resolution target in hours"]', '1')
    await waitText('Resolved within can’t be shorter than first response (High).')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save targets').disabled`), 'cannot save out-of-order targets')
    await fill('[aria-label="High resolution target in hours"]', String(settings.slaHighResolutionMinutes / 60))
    await fill('[aria-label="Critical first response target in hours"]', '0.5')
    await click('Save targets')
    await until(() => settings.slaCriticalResponseMinutes === 30, 'targets saved in minutes')
    assert.equal(settings.slaHighResponseMinutes, 240, 'only changed targets are sent')
    await fill('[aria-label="Start the backup at"]', '03:30')
    await click('Save backup time')
    await until(() => settings.backupTimeMinute === 210, 'backup time saved in minutes')
    await navigate('/admin/system-health')
    await waitText('Database backup')
    await waitText('Never succeeded')
    await click('Back up now')
    await until(() => backupsStarted === 1, 'backup started')
    await waitText('Backup started.')
    await waitText('daily/2026-12-10T020000Z-run1.dump.enc')
    assert(await evaluate(`document.body.textContent.includes('pg_dump 17.7')`), 'pg_dump version shown')
    console.log('PASS: super admin sets the backup time, sees backup health and starts a backup; admins see backup settings read-only')
    await navigate('/admin/announcements')
    await waitText('No announcements yet')
    await click('New announcement')
    await fill('[aria-label="Announcement message"]', 'Email is down, we are on it')
    await evaluate(`document.querySelector('[aria-label="Outage"]').click()`)
    await waitText('Preview')
    await click('Publish announcement')
    await until(() => announcements.length === 1 && announcements[0].level === 'OUTAGE', 'announcement published')
    await until(async () => await evaluate(`!!document.querySelector('.announcements [role="alert"]')?.textContent.includes('Email is down')`), 'outage banner shown')
    assert(!await evaluate(`!!document.querySelector('.announcements [aria-label="Dismiss announcement"]')`), 'outages cannot be dismissed')
    await click('End now')
    // Confirmed in a dialog first.
    await waitText('End this announcement now?')
    assert.equal(announcements[0].state, 'ACTIVE', 'nothing ended before confirming')
    await click('End now')
    await until(() => announcements[0].state === 'ENDED', 'announcement ended')
    await until(async () => !await evaluate(`!!document.querySelector('.announcements')`), 'banner removed')
    await click('Delete')
    await waitText('Delete this announcement?')
    await evaluate(`document.querySelector('dialog form').requestSubmit()`)
    await waitText('No announcements yet')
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
      `[...document.querySelector('[data-account-id="2"]').querySelectorAll('button')].some(b => b.textContent === 'Edit account')`,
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
  await until(() => evaluate("document.querySelectorAll('[data-account-id]').length === 20"), 'bounded directory')
  await waitText('1–20 of 61')
  await evaluate(`document.querySelector('[aria-label="Page 2"]').click()`)
  await until(() => evaluate("document.querySelectorAll('[data-account-id]').length === 20 && !!document.querySelector('[data-account-id=\"1040\"]')"), 'directory page 2')
  await waitText('21–40 of 61')
  await evaluate(`document.querySelector('[aria-label="Page 4"]').click()`)
  await until(() => evaluate("document.querySelectorAll('[data-account-id]').length === 1 && !!document.querySelector('[data-account-id=\"1000\"]')"), 'directory final page')
  await waitText('61–61 of 61')
  assert.equal(await evaluate('location.search.includes("page=4")'), true)
  await setMultiSelectFilter(evaluate, 'Account role filter', 'Agent')
  await until(() => evaluate("document.querySelectorAll('[data-account-id]').length === 20 && !document.querySelector('[data-account-id=\"1060\"]') && !new URLSearchParams(location.search).has('page')"), 'role filter resets to page 1')
  await setMultiSelectFilter(evaluate, 'Account status filter', 'Active')
  await waitText('No matching accounts')
  await navigate('/admin/accounts?search=scale&role=EMPLOYEE&status=ACTIVE')
  await until(() => evaluate("document.querySelectorAll('[data-account-id]').length === 20"), 'directory deep filters')
  assert.equal(await evaluate("document.querySelector('[data-filter=\"Account role filter\"]').textContent.trim()"), 'Account role filter: Roles · 1')
  assert.deepEqual(await checkedFilterOptions(evaluate, 'Account role filter'), ['Employee'])
  const scaleTeam = teams.find(t => t.id === 1)
  const originalMemberIds = scaleTeam.memberIds
  scaleTeam.memberIds = accounts.filter(a => a.id >= 1000).map(a => a.id)
  await navigate('/admin/organization/teams/1')
  await until(() => evaluate("document.querySelectorAll('.team-members-table tbody tr').length === 20 && !!document.querySelector('[aria-label=\"Member pages\"]')"), 'numbered member pages')
  await evaluate("document.querySelector('[aria-label=\"Member pages\"] [aria-label=\"Page 2\"]').click()")
  await until(() => evaluate("location.search === '?page=2' && document.querySelector('[aria-label=\"Member pages\"] [aria-current=page]')?.textContent === '2'"), 'second member page')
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
  {
    const staff = accounts.find(a => a.role === 'AGENT' || a.role === 'MANAGER')
    const askRole = async (count, role) => {
      followed.set(staff.id, count)
      await evaluate(`(() => { const row = document.querySelector('[data-account-id="${staff.id}"]'); row.querySelector('.action-menu-trigger').click(); [...row.querySelectorAll('button')].find(b => b.textContent.trim() === 'Change role').click() })()`)
      await fill('[aria-label="New role"]', role)
      await until(() => evaluate(`!document.querySelector('dialog[open] button[type=submit]').disabled`), 'role can be confirmed')
      const text = await evaluate(`document.querySelector('dialog[open]').textContent`)
      await evaluate(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Cancel').click()`)
      await until(() => evaluate(`!document.querySelector('dialog[open]')`), 'role dialog closed')
      return text
    }
    assert((await askRole(3, 'EMPLOYEE')).includes('They will stop following 3 tickets.'))
    assert((await askRole(1, 'EMPLOYEE')).includes('They will stop following 1 ticket.'))
    assert(!(await askRole(0, 'EMPLOYEE')).includes('stop following'))
    assert(!(await askRole(3, 'ADMIN')).includes('stop following'))
    console.log('PASS: changing a role to employee says how many tickets they stop following')
  }
  const invited = accounts.find(a => a.role === 'ADMIN' && a.activatedAt === null)
  assert(invited)
  await evaluate(`(() => { const row = document.querySelector('[data-account-id="${invited.id}"]'); row.querySelector('.action-menu-trigger').click(); [...row.querySelectorAll('button')].find(b => b.textContent.trim() === '${invited.activatedAt ? 'Send password reset' : 'Resend activation'}').click() })()`)
  await waitText('Instructions sent to the account email.')
  const activation = securityMail.filter(m => m.account.id === invited.id && m.type === 'activation').at(-1)
  securitySession = false
  await navigate(`/activate#token=${activation.token}`)
  await waitText('Activate your account')
  assert.equal(await evaluate('location.hash'), '')
  assert(!(await evaluate('JSON.stringify(localStorage) + JSON.stringify(sessionStorage)')).includes(activation.token))
  await fill('#new-password', 'UserChosenPassword123!')
  await fill('#confirm-password', 'UserChosenPassword123!')
  await click('Save password')
  await waitText('Your password is saved. You can sign in now.')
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
  // A reset is confirmed first.
  await waitText('Their current password keeps working until they do.')
  assert(!securityMail.some(m => m.account.id === invited.id && m.type === 'reset'), 'nothing sent before confirming')
  await click('Send reset email')
  await waitText('Instructions sent to the account email.')
  assert(securityMail.some(m => m.account.id === invited.id && m.type === 'reset'))
  securitySession = false
  await navigate('/forgot-password')
  await fill('input[name="email"], input[type="email"]', invited.email)
  await click('Send reset link')
  await waitText('If this email has an account here')
  const reset = securityMail.filter(m => m.account.id === invited.id && m.type === 'reset').at(-1)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  securitySession = true
  user = invited
  await navigate(`/reset-password#token=${reset.token}`)
  await waitText('Reset your password')
  assert.equal(await evaluate('location.hash'), '')
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  await fill('#new-password', 'NewUserPassword456!')
  await fill('#confirm-password', 'Mismatch')
  assert(await evaluate('document.querySelector("button[type=submit]").disabled'))
  await waitText('Both passwords must match.')
  await fill('#confirm-password', 'NewUserPassword456!')
  await click('Save password')
  await waitText('Sign in with your new password.')
  assert.equal(await evaluate('location.pathname'), '/reset-password')
  await click('Sign in')
  await waitText('Use your company email and password.')
  await fill('input[name="email"], input[type="email"]', invited.email)
  await fill('input[type="password"]', 'UserChosenPassword123!')
  await evaluate(`document.querySelector('form').requestSubmit()`)
  await waitText('Invalid credentials')
  await fill('input[type="password"]', 'NewUserPassword456!')
  await evaluate(`document.querySelector('form').requestSubmit()`)
  await until(() => evaluate("document.querySelector('h1')?.textContent === 'Administration'"), 'administration heading')
  securitySession = false
  await navigate(`/reset-password#token=${reset.token}`)
  await waitText('This one is missing, expired or already used.')
  await navigate('/activate')
  await waitText('You need a new link')
  await navigate('/resend-activation')
  securityRateLimit = true
  await fill('input[name="email"], input[type="email"]', 'unknown@example.test')
  await click('Send activation email')
  await waitText('Too many requests')
  securityRateLimit = false
  await click('Send activation email')
  await waitText('If this email has an account that still needs activation')
  console.log('PASS: activation mail, memory-only fragment, no auto-login, user-owned passwords, admin resend/reset links, forgot/reset, old password rejection, replay, rate limits and mobile security pages')
  }
  await droppedRequestsSettled()
  assert.deepEqual(browserErrors, [])
  console.log(
    'PASS: protected administration routes, unrelated requester ticket denial, no support authority, no runtime/console errors',
  )
  a11y.finish()
  console.log('Administration browser acceptance checks passed.')
  }
} catch (error) {
  await saveFailure({ flow: process.argv.includes('--manual-polish') ? 'administration-manual-polish' : 'administration', failure: error, port: browser.port, log: serverLog })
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
        closing = true
        if (socket?.readyState !== WebSocket.OPEN) return
        await send('Browser.close').catch(() => {})
        socket.close()
      },
      () => {
        for (const call of pending.values()) {
          clearTimeout(call.timer)
          call.reject(new Error('Browser closed'))
        }
        pending.clear()
      },
    ],
  })
}
