// Data protection in a real browser against a mocked API: the public privacy
// notice, retention settings with preview and waiting changes, legal holds,
// erasure with its handover check, download my data and the all-tickets export.
import assert from 'node:assert/strict'
import { createA11y } from './a11y.mjs'
import { cleanUp } from './cleanup.mjs'
import { startBrowser } from './browser.mjs'
import { recordOutput, saveFailure } from './failure-report.mjs'
import { pageCommands } from './page-commands.mjs'
import { createDroppedRequests, droppedRequestsSettled } from './dropped-requests.mjs'
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '..')
const a11y = createA11y('data-protection', () => signedIn?.role ?? 'signed out')
/** The page a step last looked at: scanned once the step's wait succeeds. */
let lastEvaluate
const vite = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '3005', '--strictPort'], {
  cwd: root,
  env: { ...process.env, VITE_API_URL: 'http://127.0.0.1:8000' },
  windowsHide: true,
  stdio: 'pipe',
})
const serverLog = recordOutput(vite)
const browser = startBrowser({ prefix: 'eds-privacy-' })

const errors = []
const calls = []
const owner = { id: 1, displayName: 'Sam Super', email: 'sam@example.test', role: 'SUPER_ADMIN', mfaEnabled: true }
let signedIn = null
const now = Date.now()
const iso = (ms) => new Date(ms).toISOString()
const periods = { anonymizeAfterDays: 1095, deleteAnonymizedAfterDays: null, attachmentDays: 365, auditSecurityDays: 365, auditBusinessDays: 1825, autoEraseInactiveAfterDays: null, assistantConversationDays: 90 }
const minimums = { anonymizeAfterDays: 365, deleteAnonymizedAfterDays: 366, attachmentDays: 30, auditSecurityDays: 365, auditBusinessDays: 365, autoEraseInactiveAfterDays: 365, assistantConversationDays: 7 }
const fixed = { mfaChallengeDays: 1, refreshTokenDays: 7, sessionDays: 30, accountTokenDays: 30, notificationDays: 180, auditIpDays: 90, backupRunDays: 365 }
let retention = { periods, pending: {}, minimums, fixed, shorteningDelayDays: 7, lastRunAt: iso(now - 864e5), updatedAt: iso(now - 864e6) }
let retentionSaved = null
const holds = [{ id: 1, reason: 'Case HR-12 (dispute)', placedAt: iso(now - 864e5), releasedAt: null, releaseReason: null, ticket: { id: 77, title: 'Laptop', anonymizedAt: null }, user: null, placedBy: { id: 1, displayName: 'Sam Super' }, releasedBy: null }]
const exportsList = []
const accounts = [
  { id: 5, displayName: 'Bea Busy', email: 'bea@example.test', role: 'AGENT', status: 'INACTIVE', activatedAt: iso(now - 9e9), mfaEnabled: false, erasedAt: null },
  { id: 6, displayName: 'Eli Gone', email: 'eli@example.test', role: 'EMPLOYEE', status: 'INACTIVE', activatedAt: iso(now - 9e9), mfaEnabled: false, erasedAt: null },
  { id: 7, displayName: 'Former user #7', email: 'erased-7@erased.invalid', role: 'EMPLOYEE', status: 'INACTIVE', activatedAt: iso(now - 9e9), mfaEnabled: false, erasedAt: iso(now - 864e5) },
]
let aiSearchSetUp = false
const noWork = { requestedTickets: [], assignedTickets: [], subtasks: [], pendingApprovals: [], openQuestions: [], teamsManaged: [], departmentsHeaded: [], directReports: 0 }
let erased = null
const settings = { aiAgent: false, aiVoiceDictation: true, aiKnowledgeSuggestions: true, helpSearchMode: 'HYBRID', autoCloseAfterHours: 72, autoCloseWarningHours: 24, waitingReminderAfterHours: 48, waitingReminderMax: 2, waitingAutoCloseAfterHours: 168, notificationEmailDelaySeconds: 120, helpSearchHourlyLimit: 20, helpSearchDailyLimit: 1000, defaultPriority: 'MEDIUM', slaCriticalResponseMinutes: 60, slaCriticalResolutionMinutes: 480, slaHighResponseMinutes: 240, slaHighResolutionMinutes: 960, slaMediumResponseMinutes: 480, slaMediumResolutionMinutes: 2400, slaLowResponseMinutes: 960, slaLowResolutionMinutes: 4800, slaCriticalAroundClock: true, businessTimezone: 'UTC', businessDays: [1, 2, 3, 4, 5], businessDayStartMinute: 540, businessDayEndMinute: 1020, staleTicketDays: 3, approvalReminderHours: 48, approvalReminderMax: 2, approvalEscalationDays: 5, backupEnabled: true, backupTimeMinute: 120, mfaRequiredManagers: false, mfaRequiredAgents: false, mfaRequiredEmployees: false, privacyContactName: 'Data Office', privacyContactEmail: 'privacy@example.test', ticketExportMaxTickets: 10000 }
const page1 = (data) => [200, { data, items: data, total: data.length, hasMore: false, page: 1, pageSize: 25 }]

const knowledgeSearches = []
let knowledgeUploads = 0
let failNextUpload = false
const uploadStamp = '2026-12-24T09:00:00.000Z'
const knowledgeDocument = { id: 31, title: 'Remote work policy.pdf', audience: 'SUPPORT', createdAt: uploadStamp, updatedAt: uploadStamp, _count: { versions: 1 }, versions: [{ id: 41, versionNumber: 1, originalName: 'policy.pdf', contentType: 'application/pdf', byteSize: 10, status: 'PUBLISHED', processingError: null, processingStartedAt: null, searchIndexStatus: 'READY', searchIndexError: null, searchIndexedAt: uploadStamp, createdAt: uploadStamp, updatedAt: uploadStamp }] }
const audienceChanges = []
function answer(method, path, body, params) {
  const query = params.get('q')
  calls.push(`${method} ${path}`)
  if (path === '/company-knowledge/versions/9/extracted-text')
    return [200, {
      aiSearchSetUp,
      revisionId: 1,
      revisionNumber: 1,
      parentRevisionId: null,
      text: 'Travel policy',
      provenanceStatus: 'VERIFIED',
      createdAt: '2026-12-01T09:00:00.000Z',
      createdBy: null,
      version: { id: 9, documentId: 9, documentTitle: 'Travel policy', versionNumber: 1, originalName: 'travel.md', contentType: 'text/markdown', status: 'READY_FOR_REVIEW' },
      publication: { approvedRevisionId: null, approvedAt: null, approvedBy: null, chunkCount: 0, searchIndexStatus: null, searchIndexError: null, searchIndexedAt: null, rejection: null },
      figures: [],
    }]
  if (path === '/company-knowledge/search') {
    knowledgeSearches.push(query)
    if (query === 'broken') return [500, { message: 'Internal server error' }]
    const reason = query === 'meaning' ? null : 'LIMIT_REACHED'
    const results = query === 'nothing' ? [] : [{ chunkId: 5, documentTitle: 'POL-008_remote_work_policy.pdf', sectionPath: ['Remote Work', 'VPN'], text: '## VPN\n\nUse **SecureConnect** on every public network.' }]
    return [200, { query, mode: reason ? 'keyword' : 'hybrid', keywordOnlyReason: reason, reranked: false, results }]
  }
  if (path === '/company-knowledge/documents' && method === 'GET')
    return [200, { items: [knowledgeDocument], queue: [], aiSearchSetUp: true, total: 1, page: 1, pageSize: 20 }]
  if (path === '/company-knowledge/documents/31/audience' && method === 'PUT') {
    audienceChanges.push(body)
    knowledgeDocument.audience = body.audience
    return [200, { documentId: 31, ...body }]
  }
  if (path === '/company-knowledge/documents' && method === 'POST') {
    knowledgeUploads++
    if (failNextUpload) {
      failNextUpload = false
      return [400, { message: 'This file is not a readable PDF.' }]
    }
    return [201, {}]
  }
  if (path === '/auth/setup/status') return [200, { available: false }]
  if (path === '/auth/refresh') return signedIn ? [200, { accessToken: 'access', user: signedIn }] : [401, { message: 'No session' }]
  if (path === '/privacy')
    return [200, { contact: { name: 'Data Office', email: 'privacy@example.test' }, retention: { ...periods, ...fixed }, services: { cloudStorage: true, cloudBackups: false, ai: true, email: true }, backups: { dailyDays: 7, weeklyDays: 28 } }]
  if (!signedIn) return [401, { message: 'Sign in' }]
  if (path === '/notifications/unread-count') return [200, { unreadCount: 0 }]
  if (path === '/approvals/summary') return [200, { pending: 0, asked: false }]
  if (path === '/settings/features') return [200, { aiAgent: false, aiVoiceDictation: false }]
  if (path === '/settings' && method === 'GET') return [200, settings]
  if (path === '/settings/retention' && method === 'GET') return [200, retention]
  if (path === '/settings/retention/preview') return [200, { on: iso(now + 7 * 864e5), ticketsAnonymized: 42, ticketsDeleted: 0, attachmentsRemoved: 0, assistantMessagesDeleted: 12, assistantConversationsDeleted: 3 }]
  if (path === '/settings/retention' && method === 'PUT') {
    retentionSaved = body
    retention = { ...retention, pending: { anonymizeAfterDays: { value: body.anonymizeAfterDays, effectiveAt: iso(now + 7 * 864e5) } }, updatedAt: iso(now) }
    return [200, retention]
  }
  if (path === '/legal-holds' && method === 'GET') return [200, holds]
  if (path === '/legal-holds' && method === 'POST') {
    const hold = { ...holds[0], id: 2, reason: body.reason, ticket: { id: body.ticketId, title: 'Printer', anonymizedAt: null } }
    holds.unshift(hold)
    return [201, hold]
  }
  if (path === '/exports/all') return [200, exportsList]
  if (path === '/exports' && method === 'GET') return [200, exportsList]
  if (path === '/exports' && method === 'POST') {
    // The server's daily limit: a 429 with its own reason, which the page must show.
    if (body.kind === 'MY_DATA' && exportsList.some((item) => item.kind === 'MY_DATA'))
      return [429, { statusCode: 429, message: 'You can download your data once a day. Try again tomorrow.', retryAfter: 86000 }]
    const item = { id: exportsList.length + 1, kind: body.kind, format: body.format ?? 'ZIP', filters: body.filters ?? {}, reason: body.reason ?? null, status: 'READY', ticketCount: 3, byteSize: 2048, error: null, createdAt: iso(now), finishedAt: iso(now), expiresAt: iso(now + 864e5), subject: null, requestedBy: { id: 1, displayName: 'Sam Super', role: 'SUPER_ADMIN' } }
    exportsList.unshift(item)
    return [201, item]
  }
  if (path === '/privacy/erasure-blocked') return [200, [{ id: 5, displayName: 'Bea Busy', onHold: false, work: { ...noWork, assignedTickets: [12] } }]]
  if (path === '/users') return page1(accounts)
  if (path === '/users/5/erasure-check') return [200, { user: accounts[0], onHold: false, blocked: true, work: { ...noWork, assignedTickets: [12, 13], teamsManaged: ['Desk'] } }]
  if (path === '/users/6/erasure-check') return [200, { user: accounts[1], onHold: false, blocked: false, work: noWork }]
  if (path === '/users/6/erase') {
    erased = body
    accounts[1] = { ...accounts[1], displayName: 'Former user #6', erasedAt: iso(now) }
    return [201, { message: 'Erased. 2 requests anonymized.', anonymizedTickets: 2 }]
  }
  if (path === '/admin/overview')
    return [200, { checkedAt: iso(now), approvals: { waiting: 0, oldestRequestedAt: null, stuck: 0, waitingForRequester: 0 }, lineManagers: { inactive: 0, none: 0 }, accounts: { notActivated: 0, failedInvitations: 0 }, mfa: { notSetUp: 0, locked: 0 }, teamsWithoutManager: 0, unroutableCategories: null, announcement: null, recentChanges: [], system: null }]
  if (path === '/users/profile/line-managers') return [200, { primary: null, secondary: [] }]
  if (path === '/organization/regions') return [200, []]
  if (path === '/organization/teams' || path === '/ticket-options/teams') return [200, [{ id: 1, name: 'Desk' }]]
  if (path === '/ticket-workspace') return [200, { teams: [] }]
  if (path === '/ticket-options') return [200, { categories: [], tags: [], regions: [], departments: [] }]
  if (path === '/auth/sessions') return [200, []]
  if (path === '/auth/mfa') return [200, { enabled: true, required: true, recoveryCodesLeft: 10 }]
  if (path === '/notifications/preferences') return [200, { items: [{ type: 'RESOLVED', email: true }] }]
  if (path === '/notifications') return [200, { items: [], hasMore: false, nextCursor: null }]
  return page1([])
}

// Uploads send multipart bodies, which are not JSON.
const json = (text) => {
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    return {}
  }
}
let port
async function until(check, label) {
  for (let i = 0; i < 150; i++) {
    if (await check()) {
      await a11y.scan(lastEvaluate)
      return
    }
    await delay(100)
  }
  throw Error(`Timed out: ${label}\n${errors.map(e => { try { return JSON.parse(e).exception?.description ?? e } catch { return e } }).join('\n').slice(0, 1500)}\n${await lastEvaluate?.("(document.querySelector('dialog[open]')?.outerHTML ?? document.body?.innerText ?? '').slice(0, 1500)").catch(() => '')}`)
}

async function open() {
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((done) => ws.addEventListener('open', done, { once: true }))
  const send = pageCommands(ws)
  const evaluate = async (expression) => {
    lastEvaluate = evaluate
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const droppedRequests = createDroppedRequests()
  ws.addEventListener('message', async (event) => {
    const data = JSON.parse(event.data)
    droppedRequests.observe(data)
    if (data.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(data.params.exceptionDetails))
    if (data.method !== 'Fetch.requestPaused') return
    const { requestId, request } = data.params
    let status = 204
    let body = {}
    try {
      if (request.method !== 'OPTIONS')
        [status, body] = answer(request.method, new URL(request.url).pathname, json(request.postData), new URL(request.url).searchParams)
    } catch (error) {
      errors.push(String(error))
      status = 500
    }
    await send('Fetch.fulfillRequest', {
      requestId,
      responseCode: status,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'Access-Control-Allow-Origin', value: 'http://127.0.0.1:3005' },
        { name: 'Access-Control-Allow-Credentials', value: 'true' },
        { name: 'Access-Control-Allow-Headers', value: 'content-type,authorization,x-requested-with' },
        { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,PATCH,DELETE,OPTIONS' },
      ],
      body: Buffer.from(JSON.stringify(body)).toString('base64'),
    }).catch(async (error) => {
      if (!(await droppedRequests.wasDropped(data.params, error))) errors.push(`${request.method} ${request.url}: ${error}`)
    })
  })
  await send('Network.enable')
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Fetch.enable', { patterns: [{ urlPattern: 'http://127.0.0.1:8000/*' }] })
  return { send, evaluate, ws }
}

// React-friendly typing and clicking by visible text or label.
const type = (page, label, value) =>
  page.evaluate(`(() => {
    const input = document.querySelector('[aria-label=${JSON.stringify(label)}]') || [...document.querySelectorAll('label')].find(l => l.textContent.includes(${JSON.stringify(label)}))?.querySelector('input');
    if (!input) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`)
const click = (page, text) =>
  // While a modal dialog is open the page behind it is inert: look inside it.
  page.evaluate(`(() => {
    const button = [...(document.querySelector('dialog[open]') || document).querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled);
    if (!button) return false;
    button.click();
    return true;
  })()`)
const text = (page) => page.evaluate("document.body?.innerText ?? ''")
const path = (page) => page.evaluate('location.pathname')
// Sets an input or textarea found by its label text, the React way.
const fill = (page, label, value) =>
  page.evaluate(`(() => {
    const scope = document.querySelector('dialog[open]') || document;
    const field = scope.querySelector('[aria-label=${JSON.stringify(label)}]') || [...scope.querySelectorAll('label')].find(l => l.textContent.includes(${JSON.stringify(label)}))?.querySelector('input,textarea');
    if (!field) return false;
    const proto = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`)
const has = async (page, words) => (await text(page)).includes(words)

try {
  await until(async () => {
    try {
      return (await fetch('http://127.0.0.1:3005')).ok
    } catch {
      return false
    }
  }, 'vite')
  port = await browser.ready()
  const page = await open()

  // 1. The public notice, reached from the sign-in page.
  await page.send('Page.navigate', { url: 'http://127.0.0.1:3005/login' })
  await until(() => page.evaluate('!!document.querySelector(\'a[href="/privacy"]\')'), 'privacy link on login')
  await page.evaluate('document.querySelector(\'a[href="/privacy"]\').click()')
  await until(() => has(page, 'privacy@example.test'), 'privacy notice')
  assert(await has(page, 'How long we keep it'))
  console.log('PASS: the privacy notice is public, linked from sign-in, and names the privacy contact')

  // 2. Retention: preview, then a shorter period waits.
  signedIn = owner
  await page.send('Page.navigate', { url: 'http://127.0.0.1:3005/admin/settings#data-retention' })
  await until(() => fill(page, 'Anonymize closed tickets after', '400'), 'retention form')
  // QA m23: deleting before anonymizing is explained next to the field.
  await until(() => fill(page, 'Delete anonymized tickets after', '390'), 'delete field')
  await until(() => has(page, 'Must be longer than anonymizing (400 days).'), 'order rule inline')
  await until(() => fill(page, 'Delete anonymized tickets after', ''), 'delete field cleared')
  await until(async () => !(await has(page, 'Must be longer than anonymizing (')), 'order rule gone')
  await until(() => click(page, 'Preview'), 'preview button')
  await until(() => has(page, '42 tickets anonymized'), 'preview result')
  await until(() => has(page, '12 assistant messages and 3 assistant conversations deleted'), 'assistant preview result')
  await until(() => has(page, 'Delete assistant messages after'), 'assistant retention field')
  await until(() => click(page, 'Save data retention'), 'save retention')
  await until(() => has(page, 'Waiting to apply'), 'pending change shown')
  assert.deepEqual(retentionSaved, { anonymizeAfterDays: 400 })
  console.log('PASS: retention preview counts what would go, and a shorter period is shown waiting')

  // 3. Admin home lists accounts automatic erasure is waiting on.
  await page.send('Page.navigate', { url: 'http://127.0.0.1:3005/admin' })
  await until(() => has(page, 'waiting for automatic erasure'), 'blocked erasure item')
  console.log('PASS: admin home lists deactivated accounts erasure is waiting on')

  // 4. Legal hold on a ticket.
  await page.send('Page.navigate', { url: 'http://127.0.0.1:3005/admin/data-protection' })
  await until(() => has(page, 'Case HR-12'), 'holds list')
  await fill(page, 'Ticket number', '88')
  await fill(page, 'Reason', 'Litigation hold for case 99')
  await until(() => click(page, 'Place hold'), 'place hold')
  await until(() => has(page, 'Litigation hold for case 99'), 'new hold listed')
  console.log('PASS: the super admin places a legal hold on a ticket')

  // 5. Erasure: blocked with the handover list, then allowed with name and code.
  await page.send('Page.navigate', { url: 'http://127.0.0.1:3005/admin/accounts' })
  await until(() => has(page, 'Bea Busy'), 'accounts')
  assert(await has(page, 'Erased'))
  const openMenu = (name) =>
    page.evaluate(`(() => { const b = document.querySelector('[aria-label="More options for ${name}"]'); if (!b) return false; b.click(); return true })()`)
  await until(() => openMenu('Bea Busy'), 'menu for Bea')
  await until(() => click(page, 'Erase personal data'), 'erase action (blocked)')
  await until(() => has(page, 'Hand this over first:'), 'handover list')
  assert(await has(page, '#12'))
  assert(await has(page, 'Only manager of: Desk'))
  // Nothing to confirm while work is left: only Close.
  assert(!(await page.evaluate(`[...document.querySelectorAll('dialog[open] button')].some(b => ['Confirm', 'Erase for good'].includes(b.textContent.trim()))`)), 'nothing to confirm while blocked')
  await page.evaluate(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Close').click()`)
  await until(async () => !(await page.evaluate('!!document.querySelector("dialog[open]")')), 'dialog closed')
  await until(() => openMenu('Eli Gone'), 'menu for Eli')
  await until(() => page.evaluate(`(() => { const b = [...document.querySelectorAll('tr')].find(r => r.textContent.includes('Eli Gone'))?.querySelectorAll('button'); const erase = b && [...b].find(x => x.textContent.trim() === 'Erase personal data'); if (!erase) return false; erase.click(); return true })()`), 'erase action')
  await until(() => fill(page, 'Reason', 'Erasure request REQ-55'), 'erase form')
  await fill(page, 'Type Eli Gone to confirm', 'Eli Gone')
  await fill(page, 'Code from your authenticator app', '123456')
  await until(() => page.evaluate(`(() => { const b = [...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Erase for good' && !b.disabled); if (!b) return false; b.click(); return true })()`), 'confirm erase')
  await until(() => erased !== null, 'erase sent')
  assert.deepEqual(erased, { reason: 'Erasure request REQ-55', confirmName: 'Eli Gone', code: '123456' })
  await until(() => has(page, 'Former user #6'), 'erased row')
  await until(() => page.evaluate(`!document.querySelector('[aria-label="More options for Former user #6"]')`), 'no actions for the newly erased account')
  assert.equal(await page.evaluate(`!!document.querySelector('[aria-label="More options for Former user #7"]')`), false, 'no actions for an erased account')
  console.log('PASS: erased accounts offer no actions')
  console.log('PASS: erasure lists work to hand over first, then needs a reason, the typed name and a code')

  // 6. Download my data.
  await page.send('Page.navigate', { url: 'http://127.0.0.1:3005/profile/data' })
  await until(() => has(page, 'You can ask for one copy a day.'), 'the daily limit is said up front')
  await until(() => click(page, 'Download my data'), 'download my data')
  await until(() => has(page, 'Download 2 KB'), 'export ready')
  assert(calls.includes('POST /exports'))
  await until(() => click(page, 'Download my data'), 'download my data again')
  await until(() => has(page, 'You can download your data once a day. Try again tomorrow.'), 'daily limit message')
  assert(!(await has(page, 'Too many requests')), 'the 429 reason is shown, not the generic text')
  console.log('PASS: download my data starts an export, lists it when ready, and a second try the same day shows the server\'s reason')

  // 7. All tickets export with a reason.
  await page.send('Page.navigate', { url: 'http://127.0.0.1:3005/admin/tickets' })
  await until(() => click(page, 'Export'), 'export button')
  await until(() => fill(page, 'Why do you need this export?', 'Quarterly audit sample'), 'export reason')
  await until(() => click(page, 'Export'), 'start export')
  await until(() => exportsList.some((item) => item.kind === 'ALL_TICKETS'), 'all tickets export')
  assert.equal(exportsList[0].reason, 'Quarterly audit sample')
  console.log('PASS: all-tickets export needs a reason and starts with the page filters')

  const approve = () => page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Approve'); return b ? { disabled: b.disabled } : null })()`)
  await page.send('Page.navigate', { url: 'http://127.0.0.1:3005/admin/company-knowledge/versions/9/review' })
  await until(() => has(page, 'Approving needs a Gemini key'), 'reason next to Approve')
  assert.deepEqual(await approve(), { disabled: true })
  aiSearchSetUp = true
  await page.send('Page.reload')
  await until(async () => (await approve())?.disabled === false, 'Approve is offered with a key')
  assert(!(await has(page, 'Approving needs a Gemini key')))
  console.log('PASS: a company document can only be approved when the server has a Gemini key')

  // 8. Company knowledge uploads (QA m15–m17).
  const choose = async (names) => {
    const files = names.map((name) => {
      const file = join(browser.profile, name)
      writeFileSync(file, `# ${name}\n\nCompany policy text.`)
      return file
    })
    const { root: documentNode } = await page.send('DOM.getDocument')
    const { nodeId } = await page.send('DOM.querySelector', { nodeId: documentNode.nodeId, selector: 'input[type=file]' })
    await page.send('DOM.setFileInputFiles', { nodeId, files })
  }
  const rows = () => page.evaluate(`document.querySelectorAll('[aria-label="Selected documents"] li').length`)
  const range = (from, count) => Array.from({ length: count }, (_, i) => `policy-${from + i}.md`)
  await page.send('Page.navigate', { url: 'http://127.0.0.1:3005/admin/company-knowledge' })
  await until(() => has(page, 'choose files'), 'knowledge uploader')
  await page.evaluate(`(() => { window.sentAudiences = []; const send = XMLHttpRequest.prototype.send; XMLHttpRequest.prototype.send = function (body) { if (body instanceof FormData) window.sentAudiences.push(body.get('audience')); return send.call(this, body) } })()`)
  failNextUpload = true
  await choose(['fake.md'])
  await until(() => click(page, 'Upload 1 file'), 'upload one')
  await until(() => has(page, 'This file is not a readable PDF.'), 'rejected upload')
  assert(!(await has(page, 'Retry 1 file')), 'a refused file is not offered for retry')
  assert(await has(page, '1 file will be skipped.'))
  await until(() => click(page, 'Clear'), 'clear')
  await choose(range(1, 21))
  await until(() => has(page, 'You can upload up to 20 files at a time; you picked 21.'), 'limit message')
  assert.equal(await rows(), 20, 'the file over the limit is not listed (QA m30)')
  assert(!(await has(page, 'policy-21.md')), 'the refused file is not shown')
  assert(await has(page, 'The extra files were not added.'))
  assert(await has(page, 'Upload 20 files'))
  await until(() => click(page, 'Clear'), 'clear again')
  await choose(range(30, 20))
  await until(async () => (await rows()) === 20, 'a later selection is not ignored')
  const before = knowledgeUploads
  await page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Upload 20 files'); b.click(); b.click() })()`)
  await until(async () => knowledgeUploads - before === 20 && (await rows()) === 0, 'batch uploaded')
  await delay(300)
  assert.equal(knowledgeUploads - before, 20, 'a double click uploads each file once')
  console.log('PASS: knowledge uploads explain the 20-file limit, accept a new selection after clearing, and upload once on a double click')

  const pickAudience = (value) => page.evaluate(`(() => { const radio = document.querySelector('dialog[open] input[value="${value}"]') ?? document.querySelector('input[value="${value}"]'); radio?.click(); return !!radio })()`)
  assert.deepEqual(await page.evaluate('[...new Set(window.sentAudiences)]'), ['SUPPORT'], 'support staff is the default')
  await choose(['open.md'])
  await until(() => pickAudience('EVERYONE'), 'audience choices on upload')
  for (const text of ['All employees, also through the assistant', 'Agents and managers get it in suggested solutions', 'Never used in AI answers']) assert(await has(page, text), text)
  await until(() => click(page, 'Upload 1 file'), 'upload for everyone')
  await until(async () => (await page.evaluate('window.sentAudiences.at(-1)')) === 'EVERYONE', 'the choice is sent')
  const row = () => page.evaluate(`document.querySelector('[aria-label="Company documents"] li')?.innerText ?? ''`)
  await until(async () => (await row()).includes('Support staff'), 'the choice shows in the list')
  await page.evaluate(`document.querySelector('button[aria-label="More options for Remote work policy.pdf"]').click()`)
  await until(() => click(page, 'Who may read this'), 'menu item')
  await until(() => page.evaluate(`document.querySelector('dialog[open]')?.innerText.includes('Pick another choice to change it.')`), 'nothing to save yet')
  assert.equal(await page.evaluate(`Math.round(document.querySelector('dialog[open]').getBoundingClientRect().width)`), 520)
  await pickAudience('ADMINS')
  await until(() => has(page, 'Saved suggestions that name it as a source are hidden.'), 'what changes')
  await until(() => click(page, 'Save'), 'save the choice')
  await until(async () => (await row()).includes('Admins only'), 'the list shows the new choice')
  assert.deepEqual(audienceChanges, [{ audience: 'ADMINS' }])
  console.log('PASS: who may read a document is chosen on upload, shown in the list, and changed from the row menu')

  const searchInside = async (text) => {
    await until(() => fill(page, 'Search inside documents', text), 'document search box')
    await until(() => click(page, 'Search'), 'search button')
  }
  await searchInside('vpn public network')
  await until(() => has(page, 'Use SecureConnect on every public network.'), 'passage excerpt')
  assert(await has(page, 'POL-008_remote_work_policy.pdf'))
  assert(await has(page, 'Remote Work › VPN'))
  assert(await has(page, 'Searching by words only: the AI search limit is reached for now.'))
  await searchInside('meaning')
  await until(async () => !(await has(page, 'Searching by words only')), 'no notice when AI search works')
  await searchInside('nothing')
  await until(() => has(page, 'Nothing found'), 'empty result')
  assert.deepEqual(knowledgeSearches, ['vpn public network', 'meaning', 'nothing'], 'one request per search, none while typing')
  console.log('PASS: searching inside documents shows title, section and excerpt, and says when it uses words only')

  await droppedRequestsSettled()
  assert.deepEqual(errors, [])
  console.log('PASS: no browser errors')
  a11y.finish()
} catch (failure) {
  await saveFailure({ flow: 'data-protection', failure, port: browser.port, log: serverLog })
  throw failure
} finally {
  await cleanUp({
    profile: browser.profile,
    prefix: 'eds-privacy-',
    processes: [...browser.processes, vite],
    steps: [() => a11y.finish({ check: false })],
  })
}
