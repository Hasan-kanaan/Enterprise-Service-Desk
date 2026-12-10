import { createA11y } from './a11y.mjs'
import { employeeVisual } from './visual-stabilization.mjs'
import { requesterAiFixture, requesterAiBrowser } from './requester-ai-browser.mjs'
import { attachmentPreviews, previewBodies } from './attachment-preview.mjs'
import { assertPrivateStorage, storageAuditScript } from './storage-audit.mjs'
import { revalidatePage } from './revalidation.mjs'
import { requestFollowup } from './request-followup.mjs'
import { requesterPolish } from './ui-polish.mjs'
import { pageFixture, historyFixture } from './list-fixture.mjs'
import assert from 'node:assert/strict'
import { communicationFixture, submission } from './communication-fixture.mjs'
import { notificationFixture } from './notification-fixture.mjs'
import { notificationSocketFixture } from './notification-socket-fixture.mjs'
const notifications = notificationFixture()
const liveNotifications = notificationSocketFixture()
const communication = communicationFixture()
const requesterAi = requesterAiFixture()
let slowOlder = false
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
const a11y = createA11y('employee', () => role)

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
let fileDialogs = 0
let socket
let serial = 0
const pending = new Map()
const browserErrors = []
const requests = []
const mutations = []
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
const ownership = {
  manager: { id: 20, displayName: 'Sara' },
  team: { id: 8, name: 'Network support' },
  agent: { id: 31, displayName: 'Ali' },
}
const features = { aiDraftAssistance: true, aiVoiceDictation: true, aiRoutingSuggestions: false, aiKnowledgeSuggestions: true, helpSearchMode: 'HYBRID' }
const suggestionRequests = []
let tickets = []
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

async function selectAttachment(selector, name) {
  await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); const transfer = new DataTransfer(); transfer.items.add(new File(['service desk'], ${JSON.stringify(name)}, { type: 'text/plain' })); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`)
}

function response(request) {
  const url = new URL(request.url), path = url.pathname
  requests.push(`${request.method} ${path}`)
  const body = submission(request).body
  if (path === '/ticket-assistance') return requesterAi.respond(body)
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
  if (path.startsWith('/notifications')) return notifications.respond(request, 10)
  if (path === '/announcements/active') return [200, { announcements: [] }]
  if (path === '/settings/features') return [200, features]
  if (path === '/help/suggestions') {
    suggestionRequests.push(body.text)
    return [200, { mode: 'HYBRID', articles: body.text.includes('vpn') ? [{ id: 7, title: 'Fix VPN drops', excerpt: 'Update the client and reconnect.', matchedBy: 'both' }] : [] }]
  }
  if (path === '/ticket-options')
    return [
      200,
      { ...options, categories: emptyCategories ? [] : options.categories },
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
      : [200, pageFixture(tickets, url)]
  if (path === '/tickets' && request.method === 'POST') {
    mutations.push({ path, body })
    assert.equal(body.categoryId, process.argv.includes('--ai') ? 5 : 4)
    assert.deepEqual(body.affectedRegionIds, process.argv.includes('--ai') ? [12] : [2])
    assert.deepEqual(body.affectedDepartmentIds, process.argv.includes('--ai') ? [13] : [3])
    assert(!('assignedManagerId' in body))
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
      assignedManagerId: null,
      assignedTeamId: null,
      assignedAgentId: null,
      ownership: { manager: null, team: null, agent: null },
      createdAt: now,
      updatedAt: now,
      resolvedAt: null,
      closedAt: null,
      currentCycle: cycles[0],
    }
    tickets.push(ticket)
    return process.argv.includes('--ai') ? [201, ticket] : [503, { message: 'Submission response interrupted' }]
  }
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
    /^\/tickets\/(\d+)(?:\/(history|cancel|status|reopen))?$/,
  )
  if (match) {
    const ticket = tickets.find((item) => item.id === Number(match[1]))
    if (!ticket) return [404, { message: 'Ticket not found' }]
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
    } else Object.assign(ticket, body)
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
        if ((new URL(request.url).searchParams.get('search') === 'scale slow' || new URL(request.url).pathname.startsWith('/socket.io/')) && /Invalid InterceptionId|CDP timeout/.test(String(error))) return
        browserErrors.push(String(error))
        await send('Fetch.failRequest', { requestId, errorReason: 'Failed' })
      }
    }
  })
  await send('Page.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.attachmentConfirmations = []; window.confirm = text => { window.attachmentConfirmations.push(text); return true }' })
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
  if (process.argv.includes('--ai')) {
    await requesterAiBrowser({ fixture: requesterAi, send, evaluate, navigate, waitText, until, click, fill, checkLabel, selectAttachment, mutations, requests, browserErrors, options, tickets })
  } else if (process.argv.includes('--visual-stabilization')) {
    await employeeVisual({ send, evaluate, navigate, waitText, until, click, fill, checkLabel, selectAttachment, tickets, requests, browserErrors, attachmentPreviews })
  } else if (process.argv.includes('--request-followup')) {
    await requestFollowup({ fileDialogs: () => fileDialogs, send, evaluate, navigate, waitText, click, fill, checkLabel, selectAttachment, tickets, options, browserErrors, original, setCycles: value => { cycles = value } })
  } else if (process.argv.includes('--ui-polish')) {
    await requesterPolish({ send, evaluate, navigate, waitText, click, fill, checkLabel, tickets, cycles, requests, browserErrors })
  } else if (process.argv.includes('--ticket-configuration')) {
    cycles = [original(142)]
    tickets.push({ id: 142, title: 'Retained configuration', description: 'Details', requesterId: 10, status: 'NEW', priority: 'MEDIUM', categoryId: 4, category: { id: 4, name: 'Archived category' }, tagIds: [7], tags: [{ id: 7, name: 'Archived tag' }], allRegions: false, allDepartments: false, affectedRegionIds: [71], affectedDepartmentIds: [72], affectedRegions: [{ id: 71, name: 'Archived region' }], affectedDepartments: [{ id: 72, name: 'Archived department' }], assignedManagerId: null, assignedTeamId: null, assignedAgentId: null, ownership: { manager: null, team: null, agent: null }, createdAt: now, updatedAt: now, resolvedAt: null, closedAt: null, currentCycle: cycles[0] })
    options.categories = [{ id: 8, name: 'Active category' }]
    options.tags = [{ id: 9, name: 'Active tag' }]
    await navigate('/tickets/new'); await waitText('Active category')
    assert.deepEqual(await evaluate(`[...document.querySelector('#ticket-category').options].map(o => o.value)`), ['0', '8'])
    assert(!await evaluate(`document.body.textContent.includes('Archived tag')`))
    assert(!await evaluate(`document.body.textContent.includes('Archived region') || document.body.textContent.includes('Archived department')`))
    await navigate('/tickets/142'); await waitText('Archived category'); await waitText('Archived tag')
    await waitText('Archived region'); await waitText('Archived department')
    assert(!await evaluate(`document.body.textContent.includes('Name unavailable')`))
    await click('Edit details'); await waitText('Archived category (ARCHIVED)'); await waitText('Archived tag (ARCHIVED)')
    for (const label of ['Archived region (ARCHIVED)', 'Archived department (ARCHIVED)']) {
      await waitText(label)
      assert(await evaluate(`[...document.querySelectorAll('label')].find(el => el.textContent.trim() === ${JSON.stringify(label)}).querySelector('input').checked`))
    }
    assert.equal(await evaluate(`document.querySelector('#ticket-category').value`), '4')
    await fill('#ticket-title', 'Unrelated edit'); await click('Save changes'); await waitText('Unrelated edit')
    await until(() => evaluate(`!document.querySelector('#ticket-title')`), 'saved')
    assert.deepEqual(mutations.at(-1).body.tagIds, [7]); assert.equal(mutations.at(-1).body.categoryId, 4)
    assert.deepEqual(mutations.at(-1).body.affectedRegionIds, [71]); assert.deepEqual(mutations.at(-1).body.affectedDepartmentIds, [72])
    await click('Edit details'); await checkLabel('Archived tag (ARCHIVED)'); await click('Save changes')
    await until(() => evaluate(`!document.querySelector('#ticket-title')`), 'saved removal')
    assert.deepEqual(mutations.at(-1).body.tagIds, [])
    emptyCategories = true
    await navigate('/tickets/new'); await waitText('Ticket categories have not been configured yet')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent === 'Submit ticket').disabled`))
    assert.deepEqual(browserErrors, [])
    console.log('PASS: active-only new choices, readable archived references, retained category/tag edits, explicit tag removal and empty category protection')
  } else {
  await navigate('/tickets')
  await waitText('No requests yet')
  assert.equal(refreshCount, 1)
  console.log('PASS: restored employee session and empty list')
  await evaluate(`document.querySelector('[aria-label="Notifications"]').click()`)
  await waitText('No notifications yet')
  await evaluate(`document.querySelector('[aria-label="Close dialog"]').click()`)
  await click('New request')
  await waitText('New request')
  await click('Submit ticket')
  await waitText('Enter a title.')
  await fill('#ticket-title', 'VPN disconnects during calls')
  await fill('#ticket-description', 'The connection drops every few minutes.')
  await waitText('Articles that might help')
  assert.equal(await evaluate(`document.querySelector('.help-suggestions a').getAttribute('href')`), '/help/7?from=suggestion')
  assert.equal(await evaluate(`document.querySelector('.help-suggestions a').target`), '_blank')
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
  await fill('#ticket-category', '4')
  await checkLabel('Beirut')
  await checkLabel('Operations')
  await evaluate(`document.querySelector('.optional-fields').open = true`)
  await checkLabel('VPN')
  await selectAttachment('input[type=file]', 'remove.txt')
  assert(await evaluate(`!!document.querySelector('[aria-label="Remove remove.txt"]')`))
  await evaluate(`document.querySelector('[aria-label="Remove remove.txt"]').click()`)
  await selectAttachment('input[type=file]', 'original.txt')
  await click('Submit ticket')
  await waitText('Submission response interrupted')
  assert(await evaluate(`!!document.querySelector('[aria-label="Remove original.txt"]')`))
  await click('Submit ticket')
  await waitText('Request #142')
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
  assert(!await evaluate(`document.querySelector('[aria-label="Original request attachments"]').textContent.includes('Delete attachment')`))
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
  await evaluate(`document.querySelector('[aria-label="Notifications"]').click()`)
  await waitText('Support replied on ticket #142.')
  await until(() => evaluate(`!!document.querySelector('[aria-label="2 unread notifications"]')`), 'unread badge')
  await evaluate(`document.querySelector('[aria-label="Mark notification ${supportNotice.id} read"]').click()`)
  await until(() => evaluate(`!!document.querySelector('[aria-label="1 unread notifications"]')`), 'mark one read')
  assert(supportNotice.readAt)
  await click('Mark all read')
  await until(() => evaluate(`!document.querySelector('.notification-badge')`), 'mark all read')
  await click('Support replied on ticket #142.')
  await waitText('Request #142')
  assert.equal(await evaluate('location.pathname'), '/tickets/142')
  notifications.add(10, 'RESOLVED', 999)
  await evaluate(`document.querySelector('[aria-label="Notifications"]').click()`)
  await waitText('Ticket #999 was resolved. Rate how it went.')
  await click('Ticket #999 was resolved. Rate how it went.')
  await waitText('This ticket could not be found')
  await evaluate(`document.querySelector('[aria-label="Notifications"]').click()`)
  await waitText('Ticket #999 was resolved. Rate how it went.')
  await evaluate(`document.querySelector('[aria-label="Close dialog"]').click()`)
  await navigate('/tickets/142')
  await waitText('Request #142')
  assert(await evaluate(`!!document.querySelector('[aria-label="Breadcrumb"] a[href="/tickets"]')`))
  await evaluate(`document.querySelector('[aria-label="Breadcrumb"] a[href="/tickets"]').click()`)
  await until(() => evaluate(`!!document.querySelector('a[href="/tickets/142"]')`), 'request list after breadcrumb navigation')
  await evaluate(`document.querySelector('a[href="/tickets/142"]').click()`)
  await waitText('Request #142')
  console.log('PASS: employee notification empty/list/badge, mark one/all read, ticket navigation and retained history after unavailable destination')
  for (let n = 0; n < 25; n++) notifications.add(10, 'REOPENED', 150 + n)
  notifications.add(10, 'SUPPORT_MESSAGE', 142, null, { id: 3, displayName: 'Ada Agent' })
  await navigate('/notifications')
  await waitText('Ada Agent from support replied on ticket #142.')
  await waitText('26 unread')
  assert(!await evaluate(`document.body.textContent.includes('Ticket #999 was resolved. Rate how it went.')`))
  await click('Load more')
  await waitText('Ticket #999 was resolved. Rate how it went.')
  await waitText('End of results')
  await click('Unread')
  await until(() => evaluate(`location.search === '?status=unread'`), 'unread filter in URL')
  await until(() => evaluate(`!document.body.textContent.includes('Ticket #999 was resolved. Rate how it went.')`), 'read notifications hidden')
  await navigate('/notifications?type=SUPPORT_MESSAGE')
  await waitText('Ada Agent from support replied on ticket #142.')
  assert(!await evaluate(`document.body.textContent.includes('was reopened.')`))
  assert.equal(await evaluate(`document.querySelector('[aria-label="Notification type filter"]').value`), 'SUPPORT_MESSAGE')
  assert(await evaluate(`[...document.querySelectorAll('button')].some(button => button.textContent === 'Mark these read')`))
  await click('Ada Agent from support replied on ticket #142.')
  await waitText('Request #142')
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
  await until(() => evaluate(`!!document.querySelector('[aria-label="1 unread notifications"]')`), 'bell badge from live signal')
  notifications.records.at(-1).readAt = new Date().toISOString()
  liveNotifications.push('read')
  await waitText('You are all caught up.')
  await until(() => evaluate(`!document.querySelector('.notification-badge')`), 'bell cleared from live signal')
  console.log('PASS: live notification signals refresh the page and bell without reload')
  await click('Email settings')
  await waitText('Email notifications')
  assert.equal(await evaluate('location.hash'), '#notification-settings')
  assert(await evaluate(`document.querySelector('button.button.primary[disabled]')?.textContent === 'Save email settings'`))
  await evaluate(`[...document.querySelectorAll('.notification-settings label')].find(label => label.textContent.includes('Support replies')).querySelector('input').click()`)
  await click('Save email settings')
  await waitText('Email settings saved')
  assert.deepEqual(notifications.preferenceUpdates.at(-1), [{ type: 'SUPPORT_MESSAGE', email: false }])
  await click('Turn all on')
  await click('Turn all off')
  await click('Save email settings')
  await until(() => notifications.preferenceUpdates.length === 2, 'turn all off saved')
  assert.deepEqual(notifications.preferenceUpdates.at(-1).map((item) => item.type).sort(), ['AUTO_CLOSE_WARNING', 'CLOSED_NO_RESPONSE', 'REOPENED', 'RESOLVED', 'WAITING_FOR_EMPLOYEE', 'WAITING_REMINDER'])
  await waitText('Turn all on')
  console.log('PASS: email notification settings save only changed types and support turn all off')
  const unsubscribeToken = `${Buffer.from(JSON.stringify({ u: 10, t: 'SUPPORT_MESSAGE', e: 9999999999 })).toString('base64url')}.signature`
  await navigate(`/unsubscribe#token=${unsubscribeToken}`)
  await waitText('Stop emails about support replies?')
  assert.equal(await evaluate('location.hash'), '')
  assert.equal(notifications.unsubscribes.length, 0)
  await click('Unsubscribe')
  await waitText('You are unsubscribed')
  assert.deepEqual(notifications.unsubscribes.at(-1), { token: unsubscribeToken, scope: 'type' })
  await click('Stop all notification emails')
  await waitText('You will no longer get notification emails.')
  assert.deepEqual(notifications.unsubscribes.at(-1), { token: unsubscribeToken, scope: 'all' })
  await navigate('/unsubscribe')
  await waitText('This unsubscribe link is not valid')
  await navigate('/unsubscribe#token=invalid')
  await waitText('This unsubscribe link is not valid')
  console.log('PASS: unsubscribe page needs one click, never acts on load, and offers stop-all')
  await navigate('/tickets/142')
  await waitText('Request #142')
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
  await until(() => evaluate(`!!document.querySelector('[aria-label="1 unread notifications"]')`), 'notification refresh after mutation')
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
  communication.fail(503)
  await click('Send message')
  await waitText('Temporary server failure')
  assert(await evaluate(`!!document.querySelector('[aria-label="Remove message.txt"]')`))
  assert.equal(await evaluate(`document.querySelector('[aria-label="Message content"]').value`), 'Employee context')
  await click('Send message')
  await waitText('Employee context')
  await until(() => evaluate(`!![...document.querySelectorAll('button')].find(el => el.textContent === 'Edit message')`), 'message posted')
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
  assert(!await evaluate(`document.body.textContent.includes('Internal notes — support only')`))
  console.log('PASS: requester conversation, own editing, edited marker, waiting reply, private-note exclusion and preserved 503/409 drafts')
  await click('Delete attachment')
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
  await click('Cancel ticket')
  await waitText('Cancel this ticket?')
  await click('Keep ticket')
  assert.equal(tickets[0].status, 'NEW')
  await click('Cancel ticket')
  await click('Confirm cancellation')
  await waitText('This ticket was cancelled.')
  assert(
    !(await evaluate(`document.body.textContent.includes('Reopen ticket')`)),
  )
  assert(
    !(await evaluate(`document.body.textContent.includes('Edit details')`)),
  )
  console.log('PASS: cancellation confirmation and terminal immutability')
  tickets[0].status = 'RESOLVED'
  tickets[0].ownership = ownership
  tickets[0].assignedManagerId = 20
  tickets[0].assignedTeamId = 8
  tickets[0].assignedAgentId = 31
  cycles[0].outcome = 'RESOLVED'
  cycles[0].resolutionSummary = 'Reinstalled the VPN client.'
  tickets[0].resolvedAt = now
  tickets[0].autoCloseAt = '2026-09-25T08:00:00.000Z'
  await revalidatePage(evaluate)
  await waitText('Your request has been resolved.')
  await waitText('Eligible for automatic closure on')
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
  await waitText('Automatically closed')
  assert(!await evaluate(`document.body.innerText.includes('Eligible for automatic closure on')`))
  tickets[0].status = 'RESOLVED'
  tickets[0].closedAt = null
  cycles[0].closedAt = null
  cycles[0].closeSource = null
  await revalidatePage(evaluate)
  await waitText('Your request has been resolved.')
  console.log('PASS: accurate auto-close date, automatic CLOSED history and resolved mobile layout')
  await waitText('Rate your experience')
  assert(await evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent === 'Submit rating').disabled`), 'rating needs a score')
  await evaluate(`document.querySelector('[role="radio"][aria-label^="4 stars"]').click()`)
  await fill('[aria-label="Review"]', '  Fast fix, thanks  ')
  await click('Submit rating')
  await waitText('Edit rating')
  assert.deepEqual(ratingUpdates.at(-1), { score: 4, comment: '  Fast fix, thanks  ' })
  await waitText('Fast fix, thanks')
  assert(await evaluate(`!!document.querySelector('[aria-label="4 out of 5 stars"]')`))
  await click('Edit rating')
  assert.equal(await evaluate(`document.querySelector('[aria-label="Review"]').value`), 'Fast fix, thanks')
  await evaluate(`document.querySelector('[role="radio"][aria-label^="2 stars"]').click()`)
  await fill('[aria-label="Review"]', '')
  await click('Update rating')
  await waitText('No review left.')
  assert.deepEqual(ratingUpdates.at(-1), { score: 2, comment: '' })
  console.log('PASS: requester rates a resolved ticket with a review, then edits the rating')
  await click('Close ticket')
  await click('Confirm closure')
  await waitText('This request is closed.')
  await click('Reopen ticket')
  assert(
    await evaluate(
      `[...document.querySelectorAll('button')].find(el => el.textContent === 'Confirm reopening').disabled`,
    ),
  )
  await fill('#reopen-reason', 'The problem returned after restarting.')
  await click('Confirm reopening')
  await waitText('Reopening #1')
  assert.equal(cycles.length, 2)
  assert.equal(cycles[1].outcome, 'CLOSED')
  assert.equal(tickets[0].closedAt, null)
  assert(!await evaluate(`document.body.innerText.includes('Eligible for automatic closure on')`))
  await waitText('Message deleted')
  assert(!await evaluate(`[...document.querySelectorAll('button')].some(el => ['Edit message', 'Delete message', 'Delete attachment'].includes(el.textContent))`))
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
  await waitText('This draft belongs to an earlier cycle')
  assert.equal(await evaluate(`document.querySelector('[aria-label="Message content"]').value`), 'Draft written before another reopening')
  assert(await evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent === 'Send message').disabled`))
  await click('Use reviewed text as new message')
  await click('Send message')
  await waitText('Reopening #2')
  assert.equal(communication.records.at(-1).createdInCycleId, cycles[0].id)
  console.log('PASS: stale-cycle draft remains blocked until explicit review and new-cycle submission')
  tickets[0].status = 'WAITING_FOR_EMPLOYEE'
  tickets[0].waitingCloseAt = '2026-09-30T08:00:00.000Z'
  await revalidatePage(evaluate)
  await waitText("If we don't hear back by")
  tickets[0].status = 'CLOSED'
  tickets[0].waitingCloseAt = null
  tickets[0].closedAt = now
  Object.assign(cycles[0], { isEnded: true, outcome: 'CLOSED', endedAt: now, closedAt: now, closeSource: 'NO_RESPONSE', closedBy: null })
  tickets[0].currentCycle = cycles[0]
  await revalidatePage(evaluate)
  await waitText("Closed because we didn't hear back. Reply to reopen.")
  await waitText('Closed with no reply from the requester')
  const cyclesBefore = cycles.length
  await fill('[aria-label="Reply to reopen"]', 'Sorry, I was away. It still fails.')
  await click('Send reply and reopen')
  await waitText('Sorry, I was away. It still fails.')
  assert.equal(cycles.length, cyclesBefore + 1)
  assert.equal(tickets[0].status, 'IN_PROGRESS')
  assert.equal(communication.records.at(-1).createdInCycleId, cycles[0].id)
  console.log('PASS: no-reply closure explains itself and a reply reopens the ticket')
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
  await evaluate(`document.querySelector('[aria-label="Notifications"]').click()`)
  await waitText('Support replied on ticket #142.')
  assert(await evaluate(`document.querySelector('dialog').getBoundingClientRect().right <= innerWidth && document.querySelector('dialog').getBoundingClientRect().left >= 0`))
  await evaluate(`document.querySelector('[aria-label="Close dialog"]').click()`)
  await navigate('/tickets/142')
  await waitText('Reopening #1')
  console.log('PASS: detail deep link survives reload')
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
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 25"), 'first bounded ticket page')
  listFailure = true
  await click('Load more')
  await waitText('Service temporarily unavailable')
  assert.equal(await evaluate("document.querySelectorAll('.ticket-row').length"), 25)
  listFailure = false
  await click('Try again')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 50"), 'second ticket page after retry')
  await click('Load more')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 61"), 'final ticket page')
  await waitText('End of results')
  assert.equal(await evaluate("new Set([...document.querySelectorAll('.ticket-row')].map(e => e.href)).size"), 61)
  await click('Open')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 25 && !document.body.textContent.includes('scale fast')"), 'filter resets cursor')
  await click('Load more')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 30"), 'active final page')
  await evaluate('history.back()')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 25 && document.body.textContent.includes('scale fast')"), 'back resets first page')
  await evaluate('history.forward()')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 25 && !document.body.textContent.includes('scale fast')"), 'forward does not revive cursor')
  await navigate('/tickets?search=scale&state=finished&status=RESOLVED')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 25"), 'deep linked filters')
  assert.equal(await evaluate(`[...document.querySelector('summary[aria-label="Filter by ticket status"]').closest('details').querySelectorAll('label')].filter(option => option.querySelector('input').checked).map(option => option.textContent.trim()).join(',')`), 'Resolved')
  await navigate('/tickets?search=scale')
  await waitText('scale fast')
  await fill('[aria-label="Search tickets"]', 'scale slow')
  await delay(370)
  await fill('[aria-label="Search tickets"]', 'scale fast')
  await until(() => evaluate("document.querySelectorAll('.ticket-row').length === 25 && !document.body.textContent.includes('scale slow')"), 'newer search wins')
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
      `[...document.querySelectorAll('button')].find(el => el.textContent === 'Submit ticket').disabled`,
    ),
  )
  emptyCategories = false
  console.log(
    'PASS: unavailable ticket, retry, search-empty and missing-catalog states',
  )
  features.aiDraftAssistance = false
  features.aiVoiceDictation = false
  await navigate('/tickets/new')
  await until(() => evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent.includes('Suggest category & details'))?.disabled === true`), 'AI assistance disabled')
  assert.equal(await evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent.includes('Suggest category & details')).closest('.admin-disabled').title`), 'Disabled by administration')
  assert(await evaluate(`[...document.querySelectorAll('button')].find(el => el.textContent.includes('Dictate'))?.disabled === true`), 'voice disabled')
  features.aiDraftAssistance = true
  features.aiVoiceDictation = true
  console.log('PASS: AI assistance and voice dictation switched off by administration are disabled with a tooltip')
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
  await waitText('Welcome back')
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
    await navigate('/approvals/170')
    await waitText('Standing desk')
    await click('Ask the requester')
    assert(await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Send question').disabled`), 'a question needs 10 characters')
    await fill('textarea', 'Do you have a note from occupational health?')
    await click('Send question')
    await until(() => approvalQuestionsAsked.length === 1, 'question sent')
    await waitText('Questions to the requester')
    await waitText("Waiting for the requester's answer.")
    assert(!await evaluate(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Ask the requester'))`), 'one open question at a time')
    assert(await evaluate(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Approve'))`), 'the approver can still decide')
    tickets = tickets.filter((item) => item.id !== 160 && item.id !== 161)
    assert.deepEqual(browserErrors, [])
    console.log('PASS: approver asks the requester, requester answers, closed questions need no answer')
  }

  for (const adminRole of ['ADMIN', 'SUPER_ADMIN']) {
    role = adminRole
    await navigate('/tickets')
    await waitText('My Requests')
    await waitText('VPN disconnects repeatedly')
    await navigate('/tickets/142')
    await waitText('VPN disconnects repeatedly')
    assert(!await evaluate("!!document.querySelector('a[href=\"/work/intake\"]')"))
    const before = requests.length
    await navigate('/work/intake')
    await waitText('This page is not available for your account')
    const leaked = requests.slice(before).filter(path => path.includes('/tickets') || path.includes('/ticket-workspace'))
    assert.deepEqual(leaked, [], 'no ticket requests from the support intake page')
    await navigate('/tickets/999999')
    await waitText('This ticket could not be found or is no longer available to you.')
  }
  assert.deepEqual(browserErrors, [])
  console.log('PASS: administrative roles retain own requests, unrelated tickets stay unavailable and support routes remain excluded')
  a11y.finish()
  console.log(
    'Browser acceptance checks passed. Screenshots: ' +
      join(tmpdir(), 'eds-employee-{desktop,mobile}.png'),
  )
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
