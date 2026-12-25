import { createA11y } from './a11y.mjs'
import { cleanUp } from './cleanup.mjs'
import { startBrowser } from './browser.mjs'
import { recordOutput, saveFailure } from './failure-report.mjs'
import { createDroppedRequests, droppedRequestsSettled } from './dropped-requests.mjs'
import { checkedFilterOptions } from './multi-select-filter.mjs'
import { submitDialog } from './submit-dialog.mjs'
import { employeeVisual } from './visual-stabilization.mjs'
import { attachmentPreviews, previewBodies } from './attachment-preview.mjs'
import { watcherFixture } from './watcher-fixture.mjs'
import { assertPrivateStorage, storageAuditScript } from './storage-audit.mjs'
import { revalidatePage } from './revalidation.mjs'
import { requestFollowup } from './request-followup.mjs'
import { requesterPolish } from './ui-polish.mjs'
import { ticketChangesFixture } from './ticket-changes-fixture.mjs'
import { numberedFixture, historyFixture } from './list-fixture.mjs'
import assert from 'node:assert/strict'
import { communicationFixture, submission } from './communication-fixture.mjs'
import { notificationFixture } from './notification-fixture.mjs'
import { notificationSocketFixture } from './notification-socket-fixture.mjs'
const notifications = notificationFixture()
const liveNotifications = notificationSocketFixture()
const communication = communicationFixture()
let slowOlder = false
import { spawn } from 'node:child_process'
import {
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
const a11y = createA11y('employee', () => role)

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
let fileDialogs = 0
let socket
let serial = 0
const pending = new Map()
const browserErrors = []
const requests = []
const mutations = []
const ticketChanges = ticketChangesFixture()
let role = 'EMPLOYEE',
  loggedIn = true,
  expired = false,
  conflict = false,
  listFailure = false,
  emptyCategories = false,
  refreshCount = 0,
  retryUnauthorized = false
const options = {
  categories: [{ id: 4, name: 'Network & connectivity' }],
  regions: [{ id: 2, name: 'Beirut' }],
  departments: [{ id: 3, name: 'Operations' }],
  tags: [{ id: 7, name: 'VPN' }],
}
const now = '2026-09-22T08:00:00.000Z'
let approvalFirst = false
const ownership = {
  managers: [{ id: 20, displayName: 'Sara' }],
  team: { id: 8, name: 'Network support' },
  agent: { id: 31, displayName: 'Ali' },
}
const features = { aiVoiceDictation: true, aiKnowledgeSuggestions: true, helpSearchMode: 'HYBRID' }
const ownDetails = { displayName: 'Maya', jobTitle: 'Accountant', phoneNumber: '+96170123456', regionId: 9 }
const profileChanges = []
const twoStep = { enabled: false, required: false, confirmedAt: null, recoveryCodesLeft: 0, lockedUntil: null }
let regionsFail = false
const suggestionRequests = []
let tickets = []
const watcherPeople = watcherFixture()
const approvalAnswers = []
const approvalQuestionsAsked = []
const approverDetail = {
  ticket: { id: 170, title: 'Standing desk', description: 'For my back', status: 'PENDING_APPROVAL', submittedAt: new Date().toISOString(), category: { id: 4, name: 'Hardware' }, requester: { id: 30, displayName: 'Report Ray', jobTitle: null, department: null }, regions: 'ALL', departments: 'ALL', attachments: [], form: null },
  approval: { rule: 'PRIMARY', state: 'PENDING', source: 'LINE_MANAGERS', skipReason: null, skipNote: null, skippedBy: null, requestedAt: new Date().toISOString(), decidedAt: null, approvers: [{ id: 1, user: { id: 10, displayName: 'Employee Eve' }, slot: 'PRIMARY', askedAt: new Date().toISOString(), decision: null, decidedAt: null, escalatedFrom: null }], questions: [] },
  canDecide: true,
  canAsk: true,
}
let cycles = []
let rating = null
const ratingUpdates = []
const original = (id) => ({
  id: id * 10,
  sequenceNumber: 1,
  type: 'ORIGINAL',
  isCurrent: true,
  isEnded: false,
  startedAt: now,
  startedBy: { id: 10, displayName: 'Maya' },
  startReason: null,
  startDisposition: null,
  outcome: null,
  endedAt: null,
  endedBy: null,
  closedAt: null,
  closedBy: null,
  resolutionSummary: null,
  ownership: { ...ownership, basis: 'CURRENT', capturedAt: null },
})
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
async function fill(selector, value) {
  await evaluate(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); const prototype = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`,
  )
  await delay(30)
}
async function checkLabel(text) {
  await evaluate(
    `(() => { const label = [...document.querySelectorAll('label')].find(el => el.textContent.trim() === ${JSON.stringify(text)}); if (!label) throw Error('Missing label'); label.querySelector('input').click(); })()`,
  )
}

async function toggleChip(text) {
  await evaluate(
    `(() => { const chip = [...document.querySelectorAll('button[aria-pressed]')].find(el => el.textContent.trim() === ${JSON.stringify(text)}); if (!chip) throw Error('Missing chip'); chip.click(); })()`,
  )
}
const tagChips = () =>
  evaluate(`[...document.querySelectorAll('ul[aria-label="Selected tags"] li')].map(li => [li.querySelector('span').textContent.trim(), li.querySelector('button').getAttribute('aria-label')])`)
const tagChecked = (text) =>
  evaluate(`[...document.querySelectorAll('label')].find(el => el.textContent.trim() === ${JSON.stringify(text)})?.querySelector('input').checked === true`)
async function removeTagChip(text) {
  await evaluate(
    `(() => { const button = document.querySelector(${JSON.stringify(`ul[aria-label="Selected tags"] button[aria-label="Remove tag ${text}"]`)}); if (!button) throw Error('Missing tag chip'); button.click(); })()`,
  )
  await delay(50)
}
const chipPressed = (text) =>
  evaluate(`[...document.querySelectorAll('button[aria-pressed]')].find(el => el.textContent.trim() === ${JSON.stringify(text)})?.getAttribute('aria-pressed') === 'true'`)
async function selectAttachment(selector, name) {
  await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); const transfer = new DataTransfer(); transfer.items.add(new File(['service desk'], ${JSON.stringify(name)}, { type: 'text/plain' })); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`)
}

function response(request) {
  const url = new URL(request.url), path = url.pathname
  requests.push(`${request.method} ${path}`)
  const body = submission(request).body
  if (/^\/tickets\/\d+\/attachments$/.test(path)) return [200, tickets.find(t => t.id === Number(path.split('/')[2]))?.attachments ?? []]
  if (/^\/tickets\/attachments\/\d+\/download$/.test(path)) {
    assert(request.headers.Authorization || request.headers.authorization)
    const preview = previewBodies.get(Number(path.split('/')[3]))
    return preview?.denied ? [404, { message: 'Attachment not found' }] : [200, preview?.bytes ?? Buffer.from('private file')]
  }
  if (path === '/auth/setup/status') return [200, { available: false }]
  if (path === '/auth/refresh') {
    refreshCount++
    return loggedIn
      ? [
          201,
          {
            accessToken: `token-${refreshCount}`,
            user: {
              id: 10,
              displayName: 'Maya',
              email: 'maya@example.test',
              role,
            },
          },
        ]
      : [401, { message: 'Invalid session' }]
  }
  if (path === '/auth/logout') {
    loggedIn = false
    return [201, {}]
  }
  if (path.startsWith('/notifications') || path === '/approvals/summary') return notifications.respond(request, 10)
  if (path === '/announcements/active') return [200, { announcements: [] }]
  if (path === '/settings/features') return [200, features]
  if (path === '/help/suggestions') {
    suggestionRequests.push(body.text)
    return [200, { mode: 'KEYWORD', keywordOnlyReason: 'LIMIT_REACHED', articles: body.text.includes('vpn') ? [{ id: 7, title: 'Fix VPN drops', excerpt: 'Update the client and reconnect.', matchedBy: 'both' }] : [] }]
  }
  if (path === '/ticket-options')
    return [
      200,
      { ...options, categories: emptyCategories ? [] : options.categories.map((category) => ({ ...category, needsApproval: approvalFirst })) },
    ]
  if (retryUnauthorized && path.startsWith('/tickets'))
    return [401, { message: 'Inactive account' }]
  if (expired && path.startsWith('/tickets')) {
    expired = false
    return [401, { message: 'Expired token' }]
  }
  if (path === '/tickets/summary') return [200, { counts: [tickets.filter(t => !['RESOLVED', 'CLOSED', 'CANCELLED'].includes(t.status)).length, tickets.filter(t => t.status === 'WAITING_FOR_EMPLOYEE').length, tickets.filter(t => t.status === 'RESOLVED').length] }]
  if (path === '/tickets' && request.method === 'GET')
    return listFailure
      ? [503, { message: 'Service temporarily unavailable' }]
      : [200, numberedFixture(tickets, url)]
  if (path === '/tickets' && request.method === 'POST') {
    mutations.push({ path, body })
    assert.equal(body.categoryId, 4)
    assert.deepEqual(body.affectedRegionIds, [2])
    assert.deepEqual(body.affectedDepartmentIds, [3])
    assert(!('assignedTeamId' in body))
    assert.equal(typeof body.clientRequestId, 'string')
    const replay = tickets.find(ticket => ticket.clientRequestId === body.clientRequestId)
    if (replay) return [201, replay]
    const id = 142
    cycles = [original(id)]
    const ticket = {
      priority: 'MEDIUM',
      ...body,
      attachments: submission(request).files,
      id,
      status: 'NEW',
      requesterId: 10,
      assignedTeamId: null,
      assignedAgentId: null,
      ownership: { managers: [], team: null, agent: null },
      createdAt: now,
      updatedAt: now,
      resolvedAt: null,
      closedAt: null,
      currentCycle: cycles[0],
    }
    tickets.push(ticket)
    return [503, { message: 'Submission response interrupted' }]
  }
  if (path === '/ticket-options/regions')
    return regionsFail
      ? [503, { message: 'Service temporarily unavailable' }]
      : [200, [{ id: 2, name: 'Beirut', archived: false }, { id: 9, name: 'Old office', archived: true }]]
  if (path === '/auth/sessions')
    return [200, ['Chrome on Windows', 'Safari on iPhone', 'Edge on Windows', 'Firefox on Linux', null, 'Chrome on Android'].map((deviceLabel, index) => ({ id: `s${index}`, createdAt: now, lastUsedAt: now, deviceLabel, current: index === 2 }))]
  if (path.startsWith('/auth/mfa')) {
    if (path === '/auth/mfa') return [200, twoStep]
    if (path === '/auth/mfa/setup') return [200, { secret: 'ABCDEFGHIJKLMNOP', uri: 'otpauth://totp/Kino:maya?secret=ABCDEFGHIJKLMNOP', expiresAt: now }]
    if (path === '/auth/mfa/disable') {
      Object.assign(twoStep, { enabled: false, confirmedAt: null })
      return [204, null]
    }
    if (body.code !== '123456') return [400, { message: 'That code is not right.' }]
    Object.assign(twoStep, { enabled: true, confirmedAt: now, recoveryCodesLeft: 10 })
    return [200, { enabled: true, recoveryCodes: Array.from({ length: 10 }, (_, index) => `ABCDE-FGHJ${index}`) }]
  }
  if (path === '/users/profile/details') return [200, ownDetails]
  if (path === '/users/profile' && request.method === 'PATCH') {
    profileChanges.push(body)
    Object.assign(ownDetails, body)
    return [200, { message: 'Profile updated' }]
  }
  if (path === '/users/profile/line-managers') return [200, { primary: null, secondary: [] }]
  const watcherAnswer = watcherPeople.respond(request, tickets, 10)
  if (watcherAnswer) return watcherAnswer
  const communicationTicket = tickets.find(item => item.id === Number(path.split('/')[2]))
  if (communicationTicket && /\/(messages|internal-notes)/.test(path))
    return communication.respond(request, communicationTicket, cycles[0], { id: 10, displayName: 'Maya', role: 'EMPLOYEE' }, true, false)
  const ratingMatch = path.match(/^\/tickets\/(\d+)\/rating$/)
  if (ratingMatch) {
    const ticket = tickets.find((item) => item.id === Number(ratingMatch[1]))
    if (!ticket || role !== 'EMPLOYEE') return [404, { message: 'Ticket rating not found' }]
    const canRate = ['RESOLVED', 'CLOSED'].includes(ticket.status)
    if (!canRate) rating = null
    if (request.method === 'PUT') {
      if (!canRate) return [409, { message: 'Only resolved tickets can be rated' }]
      ratingUpdates.push(body)
      rating = { score: body.score, comment: body.comment.trim() || null, createdAt: now, updatedAt: now }
    }
    return [200, { canRate, rating }]
  }
  const answerMatch = path.match(/^\/approvals\/(\d+)\/questions\/(\d+)\/answer$/)
  if (answerMatch && request.method === 'POST') {
    const question = tickets
      .find((item) => item.id === Number(answerMatch[1]))
      ?.approvals?.[0]?.questions.find((item) => item.id === Number(answerMatch[2]))
    if (!question) return [404, { message: 'Question not found' }]
    approvalAnswers.push({ path, body })
    Object.assign(question, { answer: body.text, answeredAt: now })
    return [201, { answered: true }]
  }
  if (path === '/approvals/170' && request.method === 'GET') return [200, approverDetail]
  if (path === '/approvals/170/questions' && request.method === 'POST') {
    approvalQuestionsAsked.push(body)
    approverDetail.approval.questions.push({ id: 9, question: body.text, askedAt: now, answer: null, answeredAt: null, closedAt: null, askedBy: { id: 10, displayName: 'Employee Eve' } })
    approverDetail.canAsk = false
    return [201, approverDetail]
  }
  const match = path.match(
    /^\/tickets\/(\d+)(?:\/(history|changes|cancel|status|reopen))?$/,
  )
  if (match) {
    const ticket = tickets.find((item) => item.id === Number(match[1]))
    if (!ticket) return [404, { message: 'Ticket not found' }]
    if (match[2] === 'changes') return [200, ticketChanges.page(ticket.id, url)]
    if (match[2] === 'history')
      return [
        200,
        {
          ticketId: ticket.id,
          currentCycleId: cycles[0].id,
          subtasksAccess: 'NONE',
          ...historyFixture(cycles, url),
        },
      ]
    if (request.method === 'GET') return [200, ticket]
    if (!match[2] && request.method === 'PATCH' && !['NEW', 'ASSIGNED'].includes(ticket.status)) return [409, { message: 'Support work has started. Add new information in the conversation so the support team can see the update.' }]
    mutations.push({ path, body })
    if (conflict) {
      conflict = false
      return [
        409,
        { message: 'Ticket changed concurrently; reload before retrying' },
      ]
    }
    if (match[2] === 'cancel') {
      ticket.status = 'CANCELLED'
      cycles[0].outcome = 'CANCELLED'
      cycles[0].isEnded = true
      cycles[0].endedAt = now
    } else if (match[2] === 'status') {
      assert.equal(body.status, 'CLOSED')
      ticket.status = 'CLOSED'
      ticket.closedAt = now
      cycles[0].outcome = 'CLOSED'
      cycles[0].closedAt = now
    } else if (match[2] === 'reopen') {
      assert(body.reason.trim())
      ticket.status = 'IN_PROGRESS'
      ticket.resolvedAt = null
      ticket.closedAt = null
      cycles[0].isCurrent = false
      cycles.unshift({
        ...original(ticket.id),
        id: ticket.id * 10 + cycles.length,
        sequenceNumber: cycles.length + 1,
        type: 'REOPENED',
        startReason: body.reason,
        startDisposition: 'CONTINUE',
      })
      ticket.currentCycle = cycles[0]
    } else return ticketChanges.save(ticket, body, { id: 10, displayName: 'Maya' })
    return [200, ticket]
  }
  return [404, { message: 'Unknown fixture endpoint' }]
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
    if (data.method === 'Page.fileChooserOpened') fileDialogs++
    if (data.method === 'Runtime.exceptionThrown')
      browserErrors.push(data.params.exceptionDetails)
    if (data.method === 'Fetch.requestPaused') {
      const { requestId, request } = data.params
      try {
        const live =
          request.method === 'OPTIONS' ? null : await liveNotifications.respond(request)
        const [status, body, lag] =
          request.method === 'OPTIONS' ? [200, {}] : live ?? response(request)
        if (lag) await delay(lag)
        if (slowOlder && new URL(request.url).searchParams.has('cursor') && new URL(request.url).pathname.endsWith('/messages')) await delay(800)
        if (new URL(request.url).searchParams.get('search') === 'scale slow') await delay(1000)
        await send('Fetch.fulfillRequest', {
          requestId,
          responseCode: status,
          responseHeaders: [
            { name: 'Content-Type', value: Buffer.isBuffer(body) ? previewBodies.get(Number(new URL(request.url).pathname.split('/')[3]))?.contentType ?? 'text/plain' : 'application/json' },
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
          body: (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))).toString('base64'),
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
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.attachmentConfirmations = []; new MutationObserver(() => { const button = document.querySelector("dialog[open] button[data-confirm]"); if (!button || button.dataset.seen || button.closest("dialog").querySelector("h2").textContent.startsWith("Add ")) return; button.dataset.seen = "1"; window.attachmentConfirmations.push(button.closest("dialog").querySelector("h2").textContent); button.click() }).observe(document, { childList: true, subtree: true })' })
  await send('Runtime.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: storageAuditScript })
  await send('Fetch.enable', {
    patterns: [{ urlPattern: 'http://localhost:8000/*' }],
  })
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1050,
    deviceScaleFactor: 1,
    mobile: false,
  })
  if (process.argv.includes('--visual-stabilization')) {
    await employeeVisual({ send, evaluate, navigate, waitText, until, click, fill, checkLabel, toggleChip, selectAttachment, tickets, requests, browserErrors, attachmentPreviews })
  } else if (process.argv.includes('--request-followup')) {
    await requestFollowup({ fileDialogs: () => fileDialogs, send, evaluate, navigate, waitText, click, fill, checkLabel, toggleChip, chipPressed, selectAttachment, tickets, options, browserErrors, original, setCycles: value => { cycles = value } })
  } else if (process.argv.includes('--ui-polish')) {
    await requesterPolish({ send, evaluate, navigate, waitText, click, fill, checkLabel, toggleChip, tickets, cycles, requests, browserErrors })
  } else if (process.argv.includes('--ticket-configuration')) {
    cycles = [original(142)]
    tickets.push({ id: 142, title: 'Retained configuration', description: 'Details', requesterId: 10, status: 'NEW', priority: 'MEDIUM', categoryId: 4, category: { id: 4, name: 'Archived category' }, tagIds: [7], tags: [{ id: 7, name: 'Archived tag' }], allRegions: false, allDepartments: false, affectedRegionIds: [71], affectedDepartmentIds: [72], affectedRegions: [{ id: 71, name: 'Archived region' }], affectedDepartments: [{ id: 72, name: 'Archived department' }], assignedTeamId: null, assignedAgentId: null, ownership: { managers: [], team: null, agent: null }, createdAt: now, updatedAt: now, resolvedAt: null, closedAt: null, currentCycle: cycles[0] })
    options.categories = [{ id: 8, name: 'Active category' }]
    options.tags = [{ id: 9, name: 'Active tag' }]
    await navigate('/tickets/new'); await waitText('Active category')
    assert.deepEqual(await evaluate(`[...document.querySelector('#ticket-category').options].map(o => o.value)`), ['0', '8'])
    assert(!await evaluate(`document.body.textContent.includes('Archived tag')`))
    assert(!await evaluate(`document.body.textContent.includes('Archived region') || document.body.textContent.includes('Archived department')`))
    assert.deepEqual(await tagChips(), [])
    await checkLabel('Active tag'); await delay(50)
    await evaluate(`document.querySelector('details.optional-fields').open = false`); await delay(50)
    assert.deepEqual(await tagChips(), [['Active tag', 'Remove tag Active tag']])
    await removeTagChip('Active tag')
    assert.deepEqual(await tagChips(), [])
    assert.equal(await tagChecked('Active tag'), false)
    await checkLabel('Active tag'); await delay(50)
    assert.deepEqual(await tagChips(), [['Active tag', 'Remove tag Active tag']])
    await checkLabel('Active tag'); await delay(50)
    assert.deepEqual(await tagChips(), [])
    await navigate('/tickets/142'); await waitText('Archived category'); await waitText('Archived tag')
    await waitText('Archived region'); await waitText('Archived department')
    assert(!await evaluate(`document.body.textContent.includes('Name unavailable')`))
    await click('Edit details'); await waitText('Archived category (archived)'); await waitText('Archived tag (archived)')
    for (const label of ['Archived region (archived)', 'Archived department (archived)']) {
      await waitText(label)
      assert(await chipPressed(label))
    }
    assert.equal(await evaluate(`document.querySelector('#ticket-category').value`), '4')
    await fill('#ticket-title', 'Unrelated edit'); await click('Save changes'); await waitText('Unrelated edit')
    await until(() => evaluate(`!document.querySelector('#ticket-title')`), 'saved')
    assert.deepEqual(mutations.at(-1).body, { title: 'Unrelated edit', base: { title: 'Retained configuration' } }, 'only the changed field is sent')
    await click('Edit details'); await waitText('Archived tag (archived)')
    assert.deepEqual(await tagChips(), [['Archived tag (archived)', 'Remove tag Archived tag (archived)']])
    await removeTagChip('Archived tag (archived)')
    assert.equal(await tagChecked('Archived tag (archived)'), false)
    assert.deepEqual(await tagChips(), [])
    await click('Save changes')
    await until(() => evaluate(`!document.querySelector('#ticket-title')`), 'saved removal')
    assert.deepEqual(mutations.at(-1).body.tagIds, [])
    emptyCategories = true
    await navigate('/tickets/new'); await waitText('Ticket categories have not been configured yet')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent === 'Submit request').disabled`))
    await droppedRequestsSettled()
    assert.deepEqual(browserErrors, [])
    console.log('PASS: active-only new choices, readable archived references, retained category/tag edits, explicit tag removal and empty category protection')
  } else {
  await navigate('/tickets')
  await waitText('No requests yet')
  assert.equal(refreshCount, 1)
  console.log('PASS: restored employee session and empty list')
  const slowClosing = `[data-slot=popover-content][data-state=closed]{animation-duration:1s!important}`
  await evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="slow-closing">${slowClosing}</style>')`)
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await waitText('No notifications yet')
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await click('New request')
  await waitText('New request')
  await click('Submit request')
  await waitText('Enter a title.')
  // QA m8: every missing detail at once, and the first one (Title) focused.
  await waitText('Select an affected region or choose all regions.')
  await waitText('Select an affected department or choose all departments.')
  await until(() => evaluate(`document.activeElement?.id === 'ticket-title'`), 'title focused first')
  await until(() => evaluate(`!document.querySelector('[data-slot=popover-content]')`), 'the notification panel is gone')
  await delay(100)
  assert.equal(await evaluate(`document.activeElement?.id`), 'ticket-title', 'a closing panel does not take the focus back')
  await evaluate(`document.querySelector('#slow-closing').remove()`)
  await fill('#ticket-title', 'VPN disconnects during calls')
  await fill('#ticket-description', 'The connection drops every few minutes.')
  await waitText('Might help')
  await until(() => evaluate(`!!document.querySelector('.help-suggestions a')`), 'suggested article listed')
  assert.equal(await evaluate(`document.querySelector('.help-suggestions a').getAttribute('href')`), '/help/7?from=suggestion')
  assert.equal(await evaluate(`document.querySelector('.help-suggestions a').target`), '_blank')
  assert(await evaluate(`document.querySelector('.help-suggestions').textContent.includes('Matching by words only, so some articles may be missing.')`), 'says why it only uses words')
  assert.equal(suggestionRequests.length, 1, 'one request after typing pauses')
  assert.equal(suggestionRequests[0], 'vpn disconnects during calls the connection drops every few minutes.')
  // "This solved my problem" in the article tab discards this draft.
  await evaluate(`(() => { const c = new BroadcastChannel('help-solved'); c.postMessage({ articleId: 7 }); c.close() })()`)
  await until(() => evaluate(`location.pathname === '/tickets'`), 'draft discarded after solved')
  await waitText('Glad a help article solved it.')
  await click('New request')
  await waitText('New request')
  assert.equal(await evaluate(`document.querySelector('#ticket-title').value`), '', 'draft cleared')
  await fill('#ticket-title', 'VPN disconnects during calls')
  await fill('#ticket-description', 'The connection drops every few minutes.')
  console.log('PASS: help article suggestions appear after typing pauses, open in a new tab, and "solved" discards the draft')
  // A refresh keeps the unsent draft (session storage); Discard empties it.
  await navigate('/tickets/new')
  await waitText('We restored your unsent draft')
  assert.equal(await evaluate(`document.querySelector('#ticket-title').value`), 'VPN disconnects during calls', 'draft survives refresh')
  assert.match(await evaluate(`sessionStorage.getItem('requestDraft')`), /VPN disconnects during calls/)
  await click('Discard draft')
  await until(() => evaluate(`document.querySelector('#ticket-title')?.value === ''`), 'discarded draft empties the form')
  assert(!await evaluate(`document.body.textContent.includes('We restored your unsent draft')`))
  assert.equal(await evaluate(`sessionStorage.getItem('requestDraft')`), null)
  await fill('#ticket-title', 'VPN disconnects during calls')
  await fill('#ticket-description', 'The connection drops every few minutes.')
  console.log('PASS: unsent request draft survives a page refresh and can be discarded')
  const approvalHint = 'This category needs approval before support starts.'
  await fill('#ticket-category', '4')
  assert(!await evaluate(`document.body.textContent.includes(${JSON.stringify(approvalHint)})`), 'no approval hint for an ordinary category')
  approvalFirst = true
  await navigate('/tickets/new')
  await until(() => evaluate(`!!document.querySelector('#ticket-category')`), 'form with an approval category')
  await fill('#ticket-category', '4')
  await waitText(approvalHint)
  assert(await evaluate(`document.querySelector('#ticket-category').getAttribute('aria-describedby').includes('category-approval')`))
  approvalFirst = false
  await navigate('/tickets/new')
  await until(() => evaluate(`!!document.querySelector('#ticket-category')`), 'form again')
  await fill('#ticket-title', 'VPN disconnects during calls')
  await fill('#ticket-description', 'The connection drops every few minutes.')
  await fill('#ticket-category', '4')
  assert.equal(await evaluate(`document.querySelector('[role=group][aria-labelledby="ticket-affectedRegionIds-label"]') !== null && document.getElementById('ticket-affectedRegionIds-label').textContent.includes('Regions')`), true, 'region chips are a labelled group')
  assert.equal(await chipPressed('Beirut'), false)
  await toggleChip('Beirut')
  assert.equal(await chipPressed('Beirut'), true, 'region chip reports aria-pressed')
  await toggleChip('Operations')
  assert.equal(await chipPressed('Operations'), true, 'department chip reports aria-pressed')
  await evaluate(`document.querySelector('.optional-fields').open = true`)
  await checkLabel('VPN')
  await selectAttachment('input[type=file]', 'remove.txt')
  assert(await evaluate(`!!document.querySelector('[aria-label="Remove remove.txt"]')`))
  await evaluate(`document.querySelector('[aria-label="Remove remove.txt"]').click()`)
  await selectAttachment('input[type=file]', 'original.txt')
  await click('Submit request')
  await waitText('Submission response interrupted')
  assert(await evaluate(`!!document.querySelector('[aria-label="Remove original.txt"]')`))
  await click('Submit request')
  await waitText('#142 · Opened')
  assert.equal(mutations.filter((item) => item.path === '/tickets').length, 2)
  assert.equal(tickets.length, 1)
  const creates = mutations.filter((item) => item.path === '/tickets')
  assert.equal(creates[0].body.clientRequestId, creates[1].body.clientRequestId)
  assert.equal(tickets[0].attachments.length, 1)
  console.log('PASS: interrupted ticket response preserves idempotency key and attachment draft on explicit retry')
  console.log(
    'PASS: validated form submits real category/scope IDs and opens detail',
  )
  await waitText('original.txt')
  await evaluate(`document.querySelector('[aria-label="Download original.txt"]').click()`)
  await until(() => requests.some(path => /attachments\/\d+\/download/.test(path)), 'authenticated file download')
  assert(!await evaluate(`document.querySelector('[aria-label="Original request attachments"]')?.innerHTML.includes('Delete attachment')`))
  console.log('PASS: draft attachment removal, multipart ticket submission, immutable attachment display/download')
  {
    // Expected time: clock time with "Due soon" and paused labels, no countdown.
    const due = '2026-12-14T12:00:00.000Z'
    const current = { target: 'FIRST_RESPONSE', dueAt: due, state: 'DUE_SOON', outsideHours: true }
    tickets[0].sla = { firstResponse: { dueAt: due, respondedAt: null, state: 'DUE_SOON' }, resolution: { dueAt: null, state: null }, current }
    await navigate(`/tickets/${tickets[0].id}`)
    await waitText('We aim to respond by')
    const notice = await evaluate(`document.querySelector('.expected-time').textContent`)
    assert.match(notice, /The clock is paused outside working hours./)
    assert.match(notice, /Due soon/)
    assert(!/left|remaining/i.test(notice), 'no countdown')
    tickets[0].sla = { ...tickets[0].sla, current: { ...current, state: 'OVERDUE', outsideHours: false } }
    await navigate(`/tickets/${tickets[0].id}`)
    await waitText('This is taking longer than we aimed for. Someone will reply as soon as possible.')
    tickets[0].sla = current
    await navigate('/tickets')
    await waitText('Reply expected by')
    const line = await evaluate(`document.querySelector('.expected-line').textContent`)
    assert.match(line, /Due soon/)
    assert.match(line, /Paused outside working hours/)
    delete tickets[0].sla
    console.log('PASS: requester sees expected time with due-soon and paused labels on the ticket and in My Requests')
  }
  await attachmentPreviews({ evaluate, navigate, waitText, until, tickets, requests, send })
  const supportNotice = notifications.add(10, 'SUPPORT_MESSAGE', 142)
  notifications.add(10, 'WAITING_FOR_EMPLOYEE', 142)
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await waitText('Support replied on ticket #142.')
  await until(() => evaluate(`document.querySelector('.notification-badge')?.textContent === '2 unread'`), 'unread badge')
  await evaluate(`document.querySelector('[data-mark-read="${supportNotice.id}"]').click()`)
  await until(() => evaluate(`document.querySelector('.notification-badge')?.textContent === '1 unread'`), 'mark one read')
  assert(supportNotice.readAt)
  await click('Mark all read')
  await until(() => evaluate(`!document.querySelector('.notification-badge')`), 'mark all read')
  await click('Support replied on ticket #142.')
  await waitText('#142 · Opened')
  assert.equal(await evaluate('location.pathname'), '/tickets/142')
  notifications.add(10, 'RESOLVED', 999)
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await waitText('Ticket #999 was resolved. Rate how it went.')
  await click('Ticket #999 was resolved. Rate how it went.')
  await waitText('This ticket could not be found')
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await waitText('Ticket #999 was resolved. Rate how it went.')
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await navigate('/tickets/142')
  await waitText('#142 · Opened')
  assert(await evaluate(`!!document.querySelector('[aria-label="Breadcrumb"] a[href="/tickets"]')`))
  await evaluate(`document.querySelector('[aria-label="Breadcrumb"] a[href="/tickets"]').click()`)
  await until(() => evaluate(`!!document.querySelector('a[href="/tickets/142"]')`), 'request list after breadcrumb navigation')
  await evaluate(`document.querySelector('a[href="/tickets/142"]').click()`)
  await waitText('#142 · Opened')
  console.log('PASS: employee notification empty/list/badge, mark one/all read, ticket navigation and retained history after unavailable destination')
  for (let n = 0; n < 25; n++) notifications.add(10, 'REOPENED', 150 + n)
  notifications.add(10, 'SUPPORT_MESSAGE', 142, null, { id: 3, displayName: 'Ada Agent' })
  await navigate('/notifications')
  await waitText('Ada Agent from support replied on ticket #142.')
  await waitText('26 unread')
  assert(!await evaluate(`document.body.textContent.includes('Ticket #999 was resolved. Rate how it went.')`))
  await waitText('1–20 of 29')
  await evaluate(`document.querySelector('[aria-label="Notification pages"] [aria-label="Page 2"]').click()`)
  await waitText('Ticket #999 was resolved. Rate how it went.')
  await waitText('21–29 of 29')
  await click('Unread · 26')
  await until(() => evaluate(`location.search === '?status=unread'`), 'unread filter in URL')
  await until(() => evaluate(`!document.body.textContent.includes('Ticket #999 was resolved. Rate how it went.')`), 'read notifications hidden')
  await navigate('/notifications?type=SUPPORT_MESSAGE')
  await waitText('Ada Agent from support replied on ticket #142.')
  assert(!await evaluate(`document.body.textContent.includes('was reopened.')`))
  assert.equal(await evaluate(`document.querySelector('[aria-label="Notification type filter"]').value`), 'SUPPORT_MESSAGE')
  assert(await evaluate(`[...document.querySelectorAll('button')].some(button => button.textContent === 'Mark these read')`))
  await click('Ada Agent from support replied on ticket #142.')
  await waitText('#142 · Opened')
  await navigate('/notifications')
  await waitText('25 unread')
  await click('Mark all read')
  await waitText('You are all caught up.')
  assert(notifications.records.filter((n) => n.recipientUserId === 10).every((n) => n.readAt))
  await until(() => liveNotifications.connected, 'live notification socket')
  assert(liveNotifications.tokens.at(-1)?.startsWith('token-'))
  notifications.add(10, 'SUPPORT_MESSAGE', 142, null, { id: 3, displayName: 'Live Agent' })
  liveNotifications.push('created')
  await waitText('Live Agent from support replied on ticket #142.')
  await waitText('1 unread')
  await until(() => evaluate(`document.querySelector('.notification-badge')?.textContent === '1 unread'`), 'bell badge from live signal')
  notifications.records.at(-1).readAt = new Date().toISOString()
  liveNotifications.push('read')
  await waitText('You are all caught up.')
  await until(() => evaluate(`!document.querySelector('.notification-badge')`), 'bell cleared from live signal')
  console.log('PASS: live notification signals refresh the page and bell without reload')
  for (const type of ['CLOSED_NO_RESPONSE', 'CLOSED_AUTOMATICALLY', 'WAITING_CLOSE_WARNING']) notifications.add(10, type, 142)
  liveNotifications.push('created')
  await waitText("Ticket #142 was closed because we didn't hear back. If you still need help, open it and reopen it with a reason.")
  await waitText('Ticket #142 was resolved and has now closed automatically. If the problem is still there, open it and reopen it with a reason.')
  await waitText('Support is waiting for your reply on ticket #142. Without one, it will close automatically soon.')
  assert(!await evaluate(`document.body.textContent.includes('Reply to reopen it')`))
  const added = notifications.add(10, 'REQUEST_WATCHER_ADDED', 142, null, { id: 3, displayName: 'Omar Agent' })
  added.subject = { id: 71, displayName: 'Hana Employee' }
  liveNotifications.push('created')
  await waitText('Omar Agent added Hana Employee as a follower on ticket #142. They can read the whole ticket. You can remove them on the request page.')
  for (const record of notifications.records) record.readAt ??= new Date().toISOString()
  liveNotifications.push('read')
  await waitText('You are all caught up.')
  console.log('PASS: closing notices only offer what the requester can do')
  await click('Email settings')
  await waitText('Email notifications')
  assert.equal(await evaluate('location.pathname'), '/profile/notifications')
  await navigate('/profile#notification-settings')
  await until(() => evaluate(`location.pathname === '/profile/notifications' && !!document.querySelector('.notification-settings [role="switch"]')`), 'the address in older emails still opens the email settings')
  const saveBar = () => evaluate(`document.querySelector('[aria-label="Unsaved email settings"]')?.textContent ?? null`)
  assert.equal(await saveBar(), null, 'nothing to save yet')
  await waitText('4 of 4 on')
  // Each email setting is a switch named after its notification type.
  assert.equal(await evaluate(`document.querySelector('.notification-settings [role="switch"][aria-label="Support replies"]').getAttribute('aria-checked')`), 'true')
  await evaluate(`document.querySelector('.notification-settings [role="switch"][aria-label="Support replies"]').click()`)
  await until(() => evaluate(`document.querySelector('.notification-settings [role="switch"][aria-label="Support replies"]').getAttribute('aria-checked') === 'false'`), 'support replies switch off')
  assert((await saveBar()).includes('1 change not saved'))
  await waitText('3 of 4 on')
  await click('Undo')
  await until(async () => (await saveBar()) === null, 'undo puts the switch back')
  await evaluate(`document.querySelector('.notification-settings [role="switch"][aria-label="Support replies"]').click()`)
  await click('Account settings')
  await until(() => evaluate(`!!document.querySelector('a[href="/profile/data"]')`), 'account sections')
  await evaluate(`document.querySelector('a[href="/profile/data"]').click()`)
  await waitText('Download my data')
  await click('Account settings')
  await until(() => evaluate(`!!document.querySelector('a[href="/profile/notifications"]')`), 'account sections')
  await evaluate(`document.querySelector('a[href="/profile/notifications"]').click()`)
  await until(async () => (await saveBar())?.includes('1 change not saved'), 'an unsaved switch survives a visit to another section')
  await click('Save')
  await waitText('Email settings saved')
  assert.deepEqual(notifications.preferenceUpdates.at(-1), [{ type: 'SUPPORT_MESSAGE', email: false }])
  await click('Turn all on')
  await click('Turn all off')
  await click('Save')
  await until(() => notifications.preferenceUpdates.length === 2, 'turn all off saved')
  assert.deepEqual(notifications.preferenceUpdates.at(-1).map((item) => item.type).sort(), ['AUTO_CLOSE_WARNING', 'CLOSED_AUTOMATICALLY', 'CLOSED_NO_RESPONSE', 'REOPENED', 'REQUEST_WATCHER_ADDED', 'RESOLVED', 'WAITING_CLOSE_WARNING', 'WAITING_FOR_EMPLOYEE', 'WAITING_REMINDER'])
  await waitText('Turn all on')
  console.log('PASS: email notification settings save only changed types and support turn all off')
  const unsubscribeToken = `${Buffer.from(JSON.stringify({ u: 10, t: 'SUPPORT_MESSAGE', e: 9999999999 })).toString('base64url')}.signature`
  await navigate(`/unsubscribe#token=${unsubscribeToken}`)
  await waitText('Emails of the type “Support replies”. You still see these updates in the app.')
  assert.equal(await evaluate('location.hash'), '')
  assert.equal(notifications.unsubscribes.length, 0)
  await click('Stop these emails')
  await waitText('No more “Support replies” emails.')
  assert.deepEqual(notifications.unsubscribes.at(-1), { token: unsubscribeToken, scope: 'type' })
  await click('Stop all notification emails')
  await waitText('No more notification emails.')
  assert.deepEqual(notifications.unsubscribes.at(-1), { token: unsubscribeToken, scope: 'all' })
  await navigate('/unsubscribe')
  await waitText('This link doesn’t work')
  await navigate('/unsubscribe#token=invalid')
  await waitText('This link doesn’t work')
  console.log('PASS: unsubscribe page needs one click, never acts on load, and offers stop-all')
  await navigate('/tickets/142')
  await waitText('#142 · Opened')
  console.log('PASS: notifications page actor text, paging, read and type filters, open and mark all read')
  await click('Edit details')
  await fill('#ticket-title', 'VPN disconnects repeatedly')
  notifications.add(10, 'SUPPORT_MESSAGE', 142)
  await click('Save changes')
  await waitText('VPN disconnects repeatedly')
  await until(
    () => evaluate(`!document.querySelector('#ticket-title')`),
    'saved edit',
  )
  await until(() => evaluate(`document.querySelector('.notification-badge')?.textContent === '1 unread'`), 'notification refresh after mutation')
  await waitText('Edit history')
  await waitText('changed the title')
  await click('Edit details')
  await fill('#ticket-title', 'Requester words')
  ticketChanges.change(tickets.find((item) => item.id === 142), 'title', 'Support words', { id: 20, displayName: 'Sara' })
  await click('Save changes')
  await waitText('Sara changed this while you were editing')
  assert.equal(await evaluate(`document.querySelector('#ticket-title').value`), 'Requester words', 'nothing typed is lost')
  await click('Keep my version')
  await click('Save changes')
  await until(() => evaluate(`!document.querySelector('#ticket-title')`), 'kept version saved')
  await waitText('Requester words')
  await click('Edit details')
  await fill('#ticket-title', 'VPN disconnects repeatedly')
  await click('Save changes')
  await until(() => evaluate(`!document.querySelector('#ticket-title')`), 'title restored')
  console.log('PASS: requester edit conflict keeps the typed text and asks which version to keep')
  conflict = true
  await click('Edit details')
  await fill('#ticket-title', 'Stale change')
  await click('Save changes')
  await waitText('Reload ticket')
  assert(
    await evaluate(
      `[...document.querySelectorAll('button')].find(el => el.textContent === 'Save changes').matches(':disabled')`,
    ),
  )
  await click('Reload ticket')
  await waitText('VPN disconnects repeatedly')
  console.log('PASS: edit and explicit conflict reload without write retry')
  await waitText('No messages yet.')
  await fill('[aria-label="Message content"]', 'Employee context')
  await selectAttachment('[aria-label="Conversation"] input[type=file]', 'message.txt')
  communication.fail(503, 'Several people are writing on this ticket right now. Try again in a moment.')
  await click('Send message')
  await waitText('Several people are writing on this ticket right now. Try again in a moment.')
  assert(await evaluate(`!!document.querySelector('[aria-label="Remove message.txt"]')`))
  assert.equal(await evaluate(`document.querySelector('[aria-label="Message content"]').value`), 'Employee context')
  assert(await evaluate(`[...document.querySelectorAll('button')].some(el => el.textContent.trim() === 'Send message' && !el.disabled)`), 'send is enabled again after busy')
  assert.equal(communication.records.length, 0, 'nothing saved on busy')
  await click('Send message')
  await waitText('Employee context')
  await until(() => evaluate(`!![...document.querySelectorAll('button')].find(el => el.textContent === 'Edit message')`), 'message posted')
  assert.equal(communication.failedKeys.length, 1)
  assert.equal(communication.records[0].clientRequestId, communication.failedKeys[0], 'the resend reuses the request key')
  assert.equal(communication.records[0].attachments.length, 1, 'the attachment is sent with the resend')
  console.log('PASS: a busy ticket (503) keeps the draft and attachment, and the resend reuses the request key')
  communication.records.push(...Array.from({ length: 61 }, (_, i) => ({ id: 10000 + i, ticketId: 142, kind: 'messages', createdInCycleId: cycles[0].id, author: { id: 20, displayName: 'Sara' }, content: `Older public ${i}`, createdAt: '2020-01-01T00:00:00.000Z', editedAt: null, deletedAt: null, attachments: [] })))
  await revalidatePage(evaluate)
  await waitText('Load older messages')
  assert.equal(await evaluate(`document.querySelectorAll('.communication-records > li').length`), 25)
  await fill('[aria-label="Message content"]', 'Paging draft')
  slowOlder = true
  await click('Load older messages')
  await revalidatePage(evaluate)
  await waitText('Load older messages')
  await delay(1000)
  assert.equal(await evaluate(`document.querySelectorAll('.communication-records > li').length`), 25)
  slowOlder = false
  await click('Load older messages')
  await waitText('Older public 20')
  assert.equal(await evaluate(`document.querySelector('[aria-label="Message content"]').value`), 'Paging draft')
  await click('Load older messages')
  await waitText('Older public 0')
  assert.equal(await evaluate(`document.querySelectorAll('.communication-records > li').length`), 62)
  await click('Send message')
  await until(() => evaluate(`document.querySelectorAll('.communication-records > li').length === 63`), 'send preserves loaded older messages')
  console.log('PASS: bounded public stream, partial-cycle paging, final page and preserved draft')
  tickets[0].status = 'WAITING_FOR_EMPLOYEE'
  await click('Edit message')
  await fill('[aria-label="Message content"]', 'Employee corrected context')
  await click('Save edit')
  await waitText('edited')
  assert.equal(tickets[0].status, 'WAITING_FOR_EMPLOYEE')
  await fill('[aria-label="Message content"]', 'The requested result')
  communication.fail(409)
  await click('Send message')
  await waitText('Reload the latest information')
  assert.equal(await evaluate(`document.querySelector('[aria-label="Message content"]').value`), 'The requested result')
  await click('Reload ticket')
  await until(() => evaluate(`!!document.querySelector('[aria-label="Message content"]')`), 'draft restored after reload')
  await click('Send message')
  await waitText('The requested result')
  assert.equal(tickets[0].status, 'IN_PROGRESS')
  assert.equal(await evaluate(`document.querySelectorAll('.communication-records > li').length`), 26)
  assert(!requests.some(path => path.includes('internal-notes')))
  assert(!await evaluate(`document.body.textContent.includes('Internal notes')`))
  console.log('PASS: requester conversation, own editing, edited marker, waiting reply, private-note exclusion and preserved 503/409 drafts')
  await evaluate(`document.querySelector('.communication-records [aria-label^="Delete attachment"]').click()`)
  await waitText('Attachment deleted')
  await click('Delete message')
  await waitText('Message deleted')
  assert(await evaluate('window.attachmentConfirmations.length >= 2'))
  assert(!await evaluate(`document.body.textContent.includes('Employee corrected context')`))
  assert.equal(tickets[0].status, 'IN_PROGRESS')
  await assertPrivateStorage(evaluate)
  console.log('PASS: prohibited credential, PII, draft, message and attachment persistence absent')
  console.log('PASS: preserved file draft after upload failure and confirmed own attachment/message tombstones')
  communication.records.push({ id: 9000, ticketId: 142, kind: 'messages', createdInCycleId: cycles[0].id, author: { id: 20, displayName: 'Sara' }, content: 'Support file reply', createdAt: now, editedAt: null, deletedAt: null, attachments: [{ id: 9001, filename: 'support.txt', byteSize: 12, createdAt: now, deletedAt: null }] })
  await revalidatePage(evaluate)
  await waitText('support.txt')
  assert(!await evaluate(`[...document.querySelectorAll('.communication-records > li')].find(el => el.textContent.includes('Support file reply')).textContent.includes('Delete')`))
  console.log('PASS: requester sees support attachment without non-author deletion controls')

  tickets[0].status = 'NEW'
  await revalidatePage(evaluate)
  await waitText('Cancel ticket')
  const helpers = () => evaluate(`document.querySelector('[aria-labelledby="ticket-helpers"]').textContent`)
  tickets[0].ownership = { ...ownership, agent: null }
  await revalidatePage(evaluate)
  await waitText('Your request is with Network support. Someone picks it up soon.')
  assert(!(await helpers()).includes('Sara'), 'the managers of the team are not listed')
  tickets[0].ownership = { team: null, managers: [], agent: null }
  await revalidatePage(evaluate)
  await waitText('Your request is in the support queue. Someone picks it up soon.')
  tickets[0].ownership = ownership
  await revalidatePage(evaluate)
  await until(async () => (await helpers()) === 'Who is helping youTeamNetwork supportAgentAli', 'team and agent')
  await click('Cancel ticket')
  await waitText('Cancel this ticket?')
  await click('Keep ticket')
  assert.equal(tickets[0].status, 'NEW')
  await click('Cancel ticket')
  await submitDialog(evaluate)
  await waitText('You cancelled this request.')
  assert(
    !(await evaluate(`document.body.textContent.includes('Reopen ticket')`)),
  )
  assert(
    !(await evaluate(`document.body.textContent.includes('Edit details')`)),
  )
  console.log('PASS: cancellation confirmation and terminal immutability')
  tickets[0].status = 'RESOLVED'
  tickets[0].ownership = ownership
  tickets[0].assignedTeamId = 8
  tickets[0].assignedAgentId = 31
  cycles[0].outcome = 'RESOLVED'
  cycles[0].resolutionSummary = 'Reinstalled the VPN client.'
  tickets[0].resolvedAt = now
  tickets[0].autoCloseAt = '2026-09-25T08:00:00.000Z'
  await revalidatePage(evaluate)
  await waitText('Your request has been resolved')
  await waitText('It closes automatically after')
  const expectedDeadline = await evaluate(`new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date('2026-09-25T08:00:00.000Z'))`)
  await waitText(expectedDeadline)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'resolved deadline fits mobile')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false })
  tickets[0].status = 'CLOSED'
  tickets[0].closedAt = tickets[0].autoCloseAt
  cycles[0].closedAt = tickets[0].autoCloseAt
  cycles[0].closeSource = 'AUTO_TIMEOUT'
  cycles[0].closedBy = null
  await revalidatePage(evaluate)
  await waitText('Closed automatically')
  assert(!await evaluate(`document.body.innerText.includes('It closes automatically after')`))
  tickets[0].status = 'RESOLVED'
  tickets[0].closedAt = null
  cycles[0].closedAt = null
  cycles[0].closeSource = null
  await revalidatePage(evaluate)
  await waitText('Your request has been resolved')
  console.log('PASS: accurate auto-close date, automatic CLOSED history and resolved mobile layout')
  await waitText('How was it?')
  assert(!await evaluate(`[...document.querySelectorAll('button')].some(el => el.textContent === 'Send rating')`), 'rating needs a score')
  await evaluate(`document.querySelector('[role="radio"][aria-label^="4 stars"]').click()`)
  await fill('[aria-label="Review"]', '  Fast fix, thanks  ')
  await click('Send rating')
  await waitText('Edit rating')
  assert.deepEqual(ratingUpdates.at(-1), { score: 4, comment: '  Fast fix, thanks  ' })
  await waitText('Fast fix, thanks')
  assert(await evaluate(`!!document.querySelector('[aria-label="4 out of 5 stars"]')`))
  await click('Edit rating')
  assert.equal(await evaluate(`document.querySelector('[aria-label="Review"]').value`), 'Fast fix, thanks')
  await evaluate(`document.querySelector('[role="radio"][aria-label^="2 stars"]').click()`)
  await fill('[aria-label="Review"]', '')
  await click('Update rating')
  await until(() => evaluate(`!!document.querySelector('[aria-label="2 out of 5 stars"]')`), 'updated rating shown')
  assert.deepEqual(ratingUpdates.at(-1), { score: 2, comment: '' })
  console.log('PASS: requester rates a resolved ticket with a review, then edits the rating')
  await click('Yes, close it')
  await submitDialog(evaluate)
  await waitText('This request is closed')
  await click('Reopen ticket')
  assert(await evaluate(`document.querySelector('dialog button[type=submit]').disabled`))
  await fill('[aria-label="Reason for reopening"]', 'The problem returned after restarting.')
  await submitDialog(evaluate)
  await waitText('Reopening #1')
  assert.equal(cycles.length, 2)
  assert.equal(cycles[1].outcome, 'CLOSED')
  assert.equal(tickets[0].closedAt, null)
  assert(!await evaluate(`document.body.innerText.includes('It closes automatically after')`))
  await waitText('Message deleted')
  assert(!await evaluate(`[...document.querySelectorAll('button')].some(el => ['Edit message', 'Delete message'].includes(el.textContent) || el.getAttribute('aria-label')?.startsWith('Delete attachment'))`))
  assert(!requests.some((item) => /subtasks/.test(item)))
  await fill('[aria-label="Message content"]', 'Draft written before another reopening')
  cycles[0].isCurrent = false
  cycles[0].isEnded = true
  cycles[0].outcome = 'RESOLVED'
  cycles.unshift({ ...cycles[0], id: cycles[0].id + 1, sequenceNumber: cycles[0].sequenceNumber + 1, isCurrent: true, isEnded: false, outcome: null })
  tickets[0].currentCycle = cycles[0]
  await click('Send message')
  await waitText('Reload the latest information')
  await click('Reload ticket')
  await waitText('You wrote this before the ticket was reopened')
  assert.equal(await evaluate(`document.querySelector('[aria-label="Message content"]').value`), 'Draft written before another reopening')
  assert(await evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent === 'Send message').disabled`))
  await click('Use it as a new message')
  await click('Send message')
  await waitText('Reopening #2')
  assert.equal(communication.records.at(-1).createdInCycleId, cycles[0].id)
  console.log('PASS: stale-cycle draft remains blocked until explicit review and new-cycle submission')
  tickets[0].status = 'WAITING_FOR_EMPLOYEE'
  tickets[0].waitingCloseAt = '2026-09-30T08:00:00.000Z'
  await revalidatePage(evaluate)
  await waitText('If we don’t hear back by')
  tickets[0].status = 'CLOSED'
  tickets[0].waitingCloseAt = null
  tickets[0].closedAt = now
  Object.assign(cycles[0], { isEnded: true, outcome: 'CLOSED', endedAt: now, closedAt: now, closeSource: 'NO_RESPONSE', closedBy: null })
  tickets[0].currentCycle = cycles[0]
  await revalidatePage(evaluate)
  await waitText('Closed because we didn’t hear back')
  await waitText('Closed with no reply from the requester')
  const cyclesBefore = cycles.length
  await fill('[aria-label="Reply to reopen"]', 'Sorry, I was away. It still fails.')
  await click('Send reply and reopen')
  await waitText('Sorry, I was away. It still fails.')
  assert.equal(cycles.length, cyclesBefore + 1)
  assert.equal(tickets[0].status, 'IN_PROGRESS')
  assert.equal(communication.records.at(-1).createdInCycleId, cycles[0].id)
  console.log('PASS: no-reply closure explains itself and a reply reopens the ticket')
  tickets[0].status = 'WAITING_FOR_EMPLOYEE'
  tickets[0].currentNotice = { kind: 'WAITING', text: 'Which laptop model do you have?', by: { id: 31, displayName: 'Ali' }, since: now }
  await revalidatePage(evaluate)
  await waitText('Which laptop model do you have?')
  assert.equal(await evaluate(`[...document.querySelectorAll('[data-slot=notice]')].filter(el => el.textContent.includes('Support is waiting for your reply.')).length`), 1, 'one box for the question')
  assert.equal(await evaluate(`document.querySelectorAll('.current-notice').length`), 1)
  tickets[0].status = 'BLOCKED'
  tickets[0].currentNotice = { kind: 'BLOCKED', text: 'The part arrives on Monday', by: { id: 31, displayName: 'Ali' }, since: now }
  await revalidatePage(evaluate)
  await waitText('Support can’t continue yet.')
  await waitText('The part arrives on Monday')
  tickets[0].status = 'IN_PROGRESS'
  tickets[0].currentNotice = null
  tickets[0].handledTogether = { status: 'BLOCKED', since: now }
  await revalidatePage(evaluate)
  await waitText('Support is handling this together with another request. Status: Blocked.')
  assert(await evaluate(`!!document.querySelector('[aria-label="Message content"]')`), 'the requester writes as before')
  assert(!(await evaluate(`!!document.querySelector('.ticket-events')`)), 'employees do not see the history')
  await navigate('/tickets')
  await waitText('Handled together with another request')
  tickets[0].handledTogether = null
  await navigate(`/tickets/${tickets[0].id}`)
  await waitText(tickets[0].title)
  console.log('PASS: one box for a question or a block, and a merged request says so in one line')
  const screenshot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(
    join(tmpdir(), 'eds-employee-desktop.png'),
    Buffer.from(screenshot.data, 'base64'),
  )
  console.log(
    'PASS: closure, required reopen reason, preserved public history, no subtask requests',
  )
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
    'mobile navigation hidden',
  )
  await evaluate(
    `document.querySelector('[aria-label="Open navigation"]').click()`,
  )
  await until(
    () =>
      evaluate(
        '!!document.querySelector(".navigation-drawer[open]")',
      ),
    'mobile navigation opens',
  )
  await evaluate(
    `document.querySelector('[aria-label="Close navigation"]').click()`,
  )
  await until(
    () =>
      evaluate(
        '!document.querySelector(".navigation-drawer[open]")',
      ),
    'mobile navigation closes',
  )
  assert(
    await evaluate('document.documentElement.scrollWidth <= window.innerWidth'),
  )
  const mobile = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(
    join(tmpdir(), 'eds-employee-mobile.png'),
    Buffer.from(mobile.data, 'base64'),
  )
  console.log(
    'PASS: mobile navigation opens/closes and layout has no horizontal overflow',
  )
  await evaluate(`document.querySelector('.notification-bell').click()`)
  await waitText('Support replied on ticket #142.')
  assert(await evaluate(`document.querySelector('dialog').getBoundingClientRect().right <= innerWidth && document.querySelector('dialog').getBoundingClientRect().left >= 0`))
  await evaluate(`document.querySelector('[aria-label="Close dialog"]').click()`)
  await navigate('/tickets/142')
  await waitText('Reopening #1')
  console.log('PASS: detail deep link survives reload')
  {
    const pick = async (search, name) => {
      if (!await evaluate(`!!document.querySelector('[aria-label="Find a person to add as a follower"]')`)) await click('Add follower')
      await fill('[aria-label="Find a person to add as a follower"]', search)
      await until(() => evaluate(`[...document.querySelectorAll('.watcher-add [role=option]')].some(b => b.textContent.includes(${JSON.stringify(name)}))`), `candidate ${name}`)
      await evaluate(`[...document.querySelectorAll('.watcher-add [role=option]')].find(b => b.textContent.includes(${JSON.stringify(name)})).click()`)
      await until(() => evaluate(`!!document.querySelector('dialog[open] [data-confirm]')`), 'watcher confirmation')
    }
    const question = () => evaluate(`document.querySelector('dialog[open] p').textContent`)
    const answer = (text) => evaluate(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}).click()`)
    await click('Add follower')
    assert(!await evaluate(`document.body.textContent.includes('Only the requester can add other colleagues')`))
    await pick('hana', 'Hana Employee')
    assert.equal(await question(), 'Hana Employee (Designer · Human Resources) will be able to read this whole ticket.')
    await answer('Cancel')
    await until(() => evaluate(`!document.querySelector('dialog[open]')`), 'confirmation closed')
    assert.deepEqual(watcherPeople.adds, [], 'Cancel adds nobody')
    await pick('hana', 'Hana Plain')
    assert.equal(await question(), 'Hana Plain will be able to read this whole ticket.')
    await answer('Cancel')
    await until(() => evaluate(`!document.querySelector('dialog[open]')`), 'confirmation closed')
    await pick('hana', 'Hana Employee')
    watcherPeople.refusal = { status: 400, message: 'This person cannot follow tickets.' }
    await answer('Add follower')
    await waitText('This person cannot follow tickets.')
    assert(!await evaluate(`document.body.textContent.includes('Could not update the followers.')`))
    watcherPeople.refusal = null
    await pick('hana', 'Hana Employee')
    await answer('Add follower')
    await waitText('Hana Employee now follows this ticket.')
    await until(() => evaluate(`document.querySelector('.watcher-list')?.textContent.includes('Hana Employee')`), 'watcher listed')
    assert.deepEqual(watcherPeople.adds, [71, 71])
    await evaluate(`document.querySelector('[aria-label="Remove Hana Employee"]').click()`)
    await waitText('Follower removed.')
    await until(() => evaluate(`!document.querySelector('.watcher-list')`), 'watcher removed')
    console.log('PASS: requester confirms a watcher by name, job title and department, and sees why an add is refused')
  }
  await navigate('/tickets/999')
  await waitText('This ticket could not be found')
  listFailure = true
  await navigate('/tickets')
  await waitText('Service temporarily unavailable')
  listFailure = false
  await click('Try again')
  await waitText('VPN disconnects repeatedly')
  await fill('input[aria-label="Search tickets"]', 'no match')
  await waitText('No matching requests')
  const originalTickets = tickets
  tickets = Array.from({ length: 61 }, (_, i) => ({ ...originalTickets[0], id: 1000 + i, title: `scale ${i < 30 ? 'slow' : 'fast'} ${i}`, status: i < 30 ? 'NEW' : 'RESOLVED', createdAt: now }))
  await navigate('/tickets?search=scale')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 20"), 'first bounded ticket page')
  await waitText('1–20 of 61')
  const seenTickets = new Set(await evaluate("[...document.querySelectorAll('.ticket-row')].map(e => e.href)"))
  listFailure = true
  await evaluate(`(() => document.querySelector('[aria-label="Next page"]').click())()`)
  await waitText('Service temporarily unavailable')
  assert.equal(await evaluate("document.querySelectorAll('.ticket-row').length"), 0, 'a failed page shows the error, not the previous rows')
  listFailure = false
  await click('Try again')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 20"), 'second ticket page after retry')
  await waitText('21–40 of 61')
  for (const href of await evaluate("[...document.querySelectorAll('.ticket-row')].map(e => e.href)")) seenTickets.add(href)
  await evaluate(`(() => document.querySelector('[aria-label="Next page"]').click())()`)
  await until(async () => (await evaluate('new URLSearchParams(location.search).get("page")')) === '3' && (await evaluate("document.querySelectorAll('.ticket-row').length")) === 20, 'third ticket page')
  await waitText('41–60 of 61')
  await until(() => evaluate(`!document.querySelector('[aria-label="Page 4"]').disabled`), 'third page settled')
  for (const href of await evaluate("[...document.querySelectorAll('.ticket-row')].map(e => e.href)")) seenTickets.add(href)
  await evaluate(`document.querySelector('[aria-label="Page 4"]').click()`)
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 1"), 'final ticket page')
  await waitText('61–61 of 61')
  for (const href of await evaluate("[...document.querySelectorAll('.ticket-row')].map(e => e.href)")) seenTickets.add(href)
  assert.equal(seenTickets.size, 61, 'the pages hold every ticket once')
  await click('Open')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 20 && !document.body.textContent.includes('scale fast') && !new URLSearchParams(location.search).has('page')"), 'filter resets to page 1')
  await evaluate(`document.querySelector('[aria-label="Page 2"]').click()`)
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 10"), 'active final page')
  await evaluate('history.back()')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 20 && !document.body.textContent.includes('scale fast') && !new URLSearchParams(location.search).has('page')"), 'back returns to the first open page')
  await evaluate('history.back()')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 1 && new URLSearchParams(location.search).get('page') === '4'"), 'back returns to the last page of all requests')
  await evaluate('history.forward()')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 20 && !document.body.textContent.includes('scale fast')"), 'forward returns to the open filter')
  await navigate('/tickets?search=scale&state=finished&status=RESOLVED')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 20"), 'deep linked filters')
  assert.equal((await checkedFilterOptions(evaluate, 'Filter by ticket status')).join(','), 'Resolved')
  await navigate('/tickets?search=scale')
  await waitText('scale fast')
  await fill('[aria-label="Search tickets"]', 'scale slow')
  await delay(370)
  await fill('[aria-label="Search tickets"]', 'scale fast')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 20 && !document.body.textContent.includes('scale slow')"), 'newer search wins')
  await delay(1100)
  assert(!await evaluate("document.body.textContent.includes('scale slow')"))
  assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
  tickets = originalTickets
  console.log('PASS: employee bounded pages, deterministic continuation, filter reset, deep reload, stale search exclusion and mobile results')
  emptyCategories = true
  await navigate('/tickets/new')
  await waitText('Ticket categories have not been configured')
  assert(
    await evaluate(
      `[...document.querySelectorAll('button')].find(el => el.textContent === 'Submit request').disabled`,
    ),
  )
  emptyCategories = false
  console.log(
    'PASS: unavailable ticket, retry, search-empty and missing-catalog states',
  )
  features.aiVoiceDictation = false
  await navigate('/tickets/new')
  await until(() => evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent.includes('Dictate'))?.disabled === true`), 'voice disabled')
  assert.equal(await evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent.includes('Dictate')).closest('.admin-disabled').title`), 'Disabled by administration')
  features.aiVoiceDictation = true
  console.log('PASS: voice dictation switched off by administration is disabled with a tooltip')
  await navigate('/tickets')
  await waitText('VPN disconnects repeatedly')
  const savedCycles = [...cycles]
  cycles.splice(0, cycles.length, ...Array.from({ length: 61 }, (_, i) => ({ ...savedCycles[0], id: 20000 + i, sequenceNumber: 61 - i, type: i === 60 ? 'ORIGINAL' : 'REOPENED', isCurrent: i === 0, isEnded: i !== 0, startReason: `Scale cycle ${61 - i}` })))
  await navigate('/tickets/142')
  await waitText('Load older history')
  assert.equal(await evaluate(`document.querySelectorAll('.cycle-list > li').length`), 25)
  await click('Load older history')
  await waitText('Scale cycle 12')
  await click('Load older history')
  await waitText('Scale cycle 1')
  assert.equal(await evaluate(`document.querySelectorAll('.cycle-list > li').length`), 61)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
  assert(!requests.some(path => path.includes('internal-notes')))
  cycles.splice(0, cycles.length, ...savedCycles)
  console.log('PASS: history bounded pages, final cycle, mobile layout and employee note exclusion')
  await navigate('/tickets')
  await waitText('VPN disconnects repeatedly')
  const before = refreshCount
  expired = true
  await revalidatePage(evaluate)
  await waitText('VPN disconnects repeatedly')
  await until(() => evaluate(`!document.querySelector('[aria-busy="true"]')`), 'refresh completed before token assertion')
  assert.equal(refreshCount, before + 1)
  loggedIn = false
  retryUnauthorized = true
  await revalidatePage(evaluate)
  await waitText('Use your company email and password.')
  console.log('PASS: token renewal and deactivated session redirects to login')
  loggedIn = true
  retryUnauthorized = false

  // An approver's question: the requester answers it on the pending request;
  // a question the request no longer needs says so.
  {
    const base = tickets.find((item) => item.id === 142) ?? tickets[0]
    const boss = { id: 20, displayName: 'Boss Bea' }
    const round = (state, questions) => ({ id: state === 'PENDING' ? 1 : 2, rule: 'PRIMARY', state, source: 'LINE_MANAGERS', skipReason: null, requestedAt: now, decidedAt: state === 'PENDING' ? null : now, recordedBy: null, approvers: [{ user: boss, slot: 'PRIMARY', askedAt: now, decision: null, decidedAt: null, escalatedFrom: null }], questions })
    tickets.push(
      { ...base, id: 160, requesterId: 10, title: 'Laptop awaiting approval', status: 'PENDING_APPROVAL', approvals: [round('PENDING', [{ id: 7, question: 'Which model do you need?', askedAt: now, answer: null, answeredAt: null, closedAt: null, askedBy: boss }])] },
      { ...base, id: 161, requesterId: 10, title: 'Cancelled laptop request', status: 'CANCELLED', approvals: [round('WITHDRAWN', [{ id: 8, question: 'Is this for travel?', askedAt: now, answer: null, answeredAt: null, closedAt: now, askedBy: boss }])] },
    )
    role = 'EMPLOYEE'
    await navigate('/tickets/160')
    await waitText('Your approver has a question')
    await waitText('Which model do you need?')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Send answer').disabled`), 'an answer needs 10 characters')
    await fill('.approval-answer textarea', 'The 14-inch model, for client visits.')
    await click('Send answer')
    await until(() => approvalAnswers.length === 1, 'answer sent')
    assert.deepEqual(approvalAnswers[0], { path: '/approvals/160/questions/7/answer', body: { text: 'The 14-inch model, for client visits.' } })
    await until(() => evaluate(`!document.body.textContent.includes('Your approver has a question')`), 'answered question leaves the form')
    await navigate('/tickets/161')
    await waitText('Is this for travel?')
    await waitText('No answer needed anymore.')
    assert(!await evaluate(`!!document.querySelector('.approval-answer')`), 'no answer box on a closed question')

    // The approver asks the requester before deciding.
    notifications.approvals = { pending: 2, asked: true }
    await navigate('/approvals/170')
    await waitText('Standing desk')
    await until(() => evaluate(`!!document.querySelector('nav [aria-label="2 waiting"]')`), 'two approvals in the menu')
    await evaluate(`[...document.querySelectorAll('aside button')].find(b => /^Ask .+ a question$/.test(b.textContent.trim())).click()`)
    assert(await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Send question').disabled`), 'a question needs 10 characters')
    await fill('textarea', 'Do you have a note from occupational health?')
    notifications.approvals = { pending: 1, asked: true }
    await click('Send question')
    await until(() => approvalQuestionsAsked.length === 1, 'question sent')
    await until(() => evaluate(`!!document.querySelector('nav [aria-label="1 waiting"]')`), 'the number follows the answer of the approver')
    await waitText('Questions and answers')
    await waitText('Reminders are paused, and you can still decide.')
    assert(!await evaluate(`[...document.querySelectorAll('button')].some(b => /^Ask .+ a question$/.test(b.textContent.trim()))`), 'one open question at a time')
    assert(await evaluate(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Approve'))`), 'the approver can still decide')
    await until(() => liveNotifications.connected, 'live updates connected')
    Object.assign(approverDetail.approval.questions.at(-1), { answer: 'Yes, from the company doctor.', answeredAt: now })
    approverDetail.canAsk = true
    liveNotifications.push()
    await waitText('Yes, from the company doctor.')
    await until(() => evaluate(`!document.body.textContent.includes('Reminders are paused')`), 'the open page follows the answer')
    tickets = tickets.filter((item) => item.id !== 160 && item.id !== 161)
    await droppedRequestsSettled()
    assert.deepEqual(browserErrors, [])
    notifications.approvals = { pending: 0, asked: false }
    console.log('PASS: approver asks the requester, requester answers, closed questions need no answer')
  }

  {
    const value = (label) => evaluate(`document.querySelector('[aria-label="${label}"]')?.value`)
    const disabled = (text) => evaluate(`[...document.querySelectorAll('dialog button')].find((el) => el.textContent.trim() === ${JSON.stringify(text)}).disabled`)
    const closed = () => until(() => evaluate(`!document.querySelector('dialog[open]')`), 'account details saved')
    for (const everyRole of ['EMPLOYEE', 'AGENT', 'MANAGER', 'ADMIN', 'SUPER_ADMIN']) {
      role = everyRole
      Object.assign(ownDetails, { displayName: 'Maya', jobTitle: 'Accountant', phoneNumber: '+96170123456', regionId: 9 })
      profileChanges.length = 0
      const before = requests.length
      await navigate('/profile/details')
      await click('Edit details')
      const editsRegion = everyRole.endsWith('ADMIN')
      const shownRegion = () => evaluate(`document.querySelector('[aria-label="Home Region"], .own-region')?.textContent ?? ''`)
      await until(async () => (await shownRegion()).includes('Old office (archived)'), `${everyRole}: saved region shown`)
      assert.equal((await evaluate(`document.querySelector('.phone-field input').value`)).replace(/\D/g, ''), '70123456', 'the saved phone is shown')
      assert.equal(await value('Home Region'), editsRegion ? '9' : undefined, 'only administrators can change it')
      assert.equal(await disabled('Save'), true, 'nothing changed yet')
      if (editsRegion) await fill('[aria-label="Home Region"]', '2')
      else await fill('[aria-label="Account job title"]', 'Bookkeeper')
      await click('Save')
      await closed()
      assert.deepEqual(profileChanges, [editsRegion ? { regionId: 2 } : { jobTitle: 'Bookkeeper' }])
      assert(!requests.slice(before).some((path) => path.includes('/organization/')), 'no admin-only request')
    }
    role = 'EMPLOYEE'
    regionsFail = true
    profileChanges.length = 0
    await navigate('/profile/details')
    await click('Edit details')
    await waitText('Could not load the regions.')
    await fill('[aria-label="Account job title"]', 'Senior accountant')
    await click('Save')
    await closed()
    assert.deepEqual(profileChanges, [{ jobTitle: 'Senior accountant' }])
    await click('Edit details')
    await waitText('Could not load the regions.')
    regionsFail = false
    await evaluate(`[...document.querySelectorAll('dialog button')].find((el) => el.textContent.trim() === 'Try again').click()`)
    await waitText('Only an administrator can change it.')
    await fill('[aria-label="Account job title"]', '')
    assert.equal(await disabled('Save'), true)
    await waitText('Enter a job title.')
    await click('Cancel')
    await droppedRequestsSettled()
    await navigate('/profile/security')
    await waitText('Where you’re signed in')
    await until(() => evaluate(`document.querySelectorAll('.session-list li').length === 4`), 'the first four sessions')
    assert(await evaluate(`document.querySelector('.session-list li').textContent.includes('This device')`), 'this device comes first')
    await click('Show 2 more')
    assert.equal(await evaluate(`document.querySelectorAll('.session-list li').length`), 6)
    await click('Set up')
    await click('Continue')
    await waitText('Add your account to the app')
    await fill('dialog [aria-label="Code from the app"]', '000000')
    await click('Turn on')
    await waitText('That code is not right.')
    await fill('dialog [aria-label="Code from the app"]', '123456')
    await click('Turn on')
    await waitText('Save your recovery codes')
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await delay(200)
    assert(await evaluate(`document.querySelectorAll('dialog[open] .mfa-recovery-codes li').length === 10 && !document.querySelector('dialog[open] [aria-label="Close dialog"]')`), 'recovery codes stay until the person says they saved them')
    await click('I saved these codes')
    await waitText('10 of 10 left')
    await click('Turn off')
    await fill('dialog input', '123456')
    await evaluate(`document.querySelector('dialog[open] button[type=submit]').click()`)
    await waitText('Add a code from an authenticator app')
    console.log('PASS: sessions show this device first, and two-step sign-in is set up and turned off in dialogs')
    console.log('PASS: every role edits their own details, and a failed region list blocks only the region')
  }

  for (const adminRole of ['ADMIN', 'SUPER_ADMIN']) {
    role = adminRole
    await navigate('/tickets')
    await waitText('My Requests')
    await waitText('VPN disconnects repeatedly')
    await navigate('/tickets/142')
    await waitText('VPN disconnects repeatedly')
    assert(!await evaluate("!!document.querySelector('a[href^=\"/work/\"]')"))
    let before = -1
    await until(async () => {
      const quiet = before === requests.length
      before = requests.length
      if (!quiet) await delay(400)
      return quiet
    }, 'the ticket page made all its requests')
    await navigate('/work/intake')
    await waitText('This page is not available for your account')
    const leaked = requests.slice(before).filter(path => path.includes('/tickets') || path.includes('/ticket-workspace'))
    assert.deepEqual(leaked, [], 'no ticket requests from the old support intake address')
    await navigate('/tickets/999999')
    await waitText('This ticket could not be found or is no longer available to you.')
  }
  await droppedRequestsSettled()
  assert.deepEqual(browserErrors, [])
  console.log('PASS: administrative roles retain own requests, unrelated tickets stay unavailable and support routes remain excluded')
  a11y.finish()
  console.log(
    'Browser acceptance checks passed. Screenshots: ' +
      join(tmpdir(), 'eds-employee-{desktop,mobile}.png'),
  )
  }
} catch (error) {
  await saveFailure({ flow: 'employee', failure: error, port: browser.port, log: serverLog })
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
