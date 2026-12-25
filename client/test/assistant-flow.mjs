import assert from 'node:assert/strict'
import { createA11y } from './a11y.mjs'
import { cleanUp } from './cleanup.mjs'
import { startBrowser } from './browser.mjs'
import { recordOutput, saveFailure } from './failure-report.mjs'
import { pageCommands } from './page-commands.mjs'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '..')
const a11y = createA11y('assistant', () => 'EMPLOYEE')
let lastEvaluate
const ORIGIN = 'http://127.0.0.1:3006'
const preview = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1', '--port', '3006', '--strictPort'], {
  cwd: root,
  windowsHide: true,
  stdio: 'pipe',
})
const serverLog = recordOutput(preview)
let previewFailure = ''
preview.stderr.on('data', (data) => {
  previewFailure += data.toString()
})
const browser = startBrowser({ prefix: 'eds-assistant-', args: ['--window-size=1440,1000'] })

const errors = []
const calls = []
const employee = { id: 10, displayName: 'Eve Employee', email: 'eve@example.test', role: 'EMPLOYEE' }
const features = { aiVoiceDictation: false, aiKnowledgeSuggestions: false, aiAgent: false, helpSearchMode: 'HYBRID', staleTicketDays: 0 }
const options = {
  requesterDefaults: { regionId: null, departmentId: 3 },
  categories: [{ id: 4, name: 'Hardware', hint: null, form: { versionId: 9, fields: [{ key: 'model', label: 'Laptop model', type: 'TEXT', required: true }] } }, { id: 6, name: 'Printers', hint: null, form: { versionId: 14, fields: [{ key: 'model', label: 'Model', type: 'TEXT', required: true }, { key: 'room', label: 'Room', type: 'TEXT', required: true }, { key: 'colour', label: 'Colour printer', type: 'CHECKBOX', required: false }] } }],
  tags: [],
  regions: [{ id: 2, name: 'Beirut' }, { id: 5, name: 'Dubai' }],
  departments: [{ id: 3, name: 'Operations' }],
}
const sent = []
const conversations = new Map()
let confirmBodies = []
const replyBodies = []
let discarded = []
let deleted = []
let failNextSend = false
let failNextVote = false
const votes = []
let serial = 0
const iso = (offset = 0) => new Date(Date.UTC(2026, 11, 17, 9, 0, 0) + offset).toISOString()
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const view = (c) => ({ id: c.id, title: c.title, createdAt: c.createdAt, lastMessageAt: c.lastMessageAt, messages: c.messages, drafts: c.drafts })
const message = (role, content, toolResult = null) => ({ id: uuid(++serial + 1000), role, content, toolName: toolResult ? 'tool' : null, toolResult, createdAt: iso(serial * 1000), canRate: role === 'ASSISTANT' && toolResult?.kind !== 'error', feedback: null })
const draftPayload = (title) => ({ title, description: 'Screen flickers', categoryId: 4, categoryName: 'Hardware', formVersionId: 9, formAnswers: { model: 'X1' }, allRegions: false, affectedRegionIds: [], allDepartments: true, affectedDepartmentIds: [] })

function reply(conversation, text) {
  if (text.includes('Tell them')) {
    const draft = { id: uuid(++serial + 2000), kind: 'REPLY', status: 'PROPOSED', payload: { ticketId: 15, title: 'Laptop screen flickers', text: 'Hello Adam, the laptop model is X1. It is on my desk until 5 pm.', cycleId: 3 }, ticketId: 15, createdAt: iso(serial * 1000) }
    conversation.drafts.push(draft)
    return [message('TOOL', '', { kind: 'draft', draftId: draft.id }), { ...message('ASSISTANT', 'I prepared a reply below. Change anything you need, then press Send reply.'), canRate: false }]
  }
  if (text.includes('last week'))
    return [message('TOOL', '', { kind: 'chats', chatIds: [conversation.id, uuid(999)] }), message('ASSISTANT', 'You asked how to reset the VPN.')]
  if (text.includes('VPN'))
    return [message('TOOL', '', { kind: 'articles', articles: [{ id: 12, title: 'Reset your VPN' }], documents: [{ id: 7, title: 'Remote work policy.pdf' }] }), message('TOOL', '', { kind: 'articles', articles: [{ id: 12, title: 'Reset your VPN' }], documents: [{ id: 7, title: 'Remote work policy.pdf' }] }), message('ASSISTANT', 'This article explains how to reset the VPN.')]
  if (text.includes('weird'))
    return [message('ASSISTANT', 'Look: <img src=x onerror=alert(1)> and [x](javascript:alert(1)) and <a href="https://evil.test">click</a>')]
  if (text.includes('no home')) {
    const draft = { id: uuid(++serial + 2000), status: 'PROPOSED', payload: { ...draftPayload('Office printer'), allRegions: false, affectedRegionIds: [5], allDepartments: true, pickRegions: true, pickDepartments: true }, ticketId: null, createdAt: iso(serial * 1000) }
    conversation.drafts.push(draft)
    return [message('TOOL', '', { kind: 'draft', draftId: draft.id }), message('ASSISTANT', 'I prepared a draft request below. Check it, change anything you need, and confirm to create it.')]
  }
  if (text.includes('laptop') || text.includes('another')) {
    const draft = { id: uuid(++serial + 2000), status: 'PROPOSED', payload: draftPayload(text.includes('another') ? 'Second laptop' : 'Laptop broken'), ticketId: null, createdAt: iso(serial * 1000) }
    conversation.drafts.push(draft)
    return [message('TOOL', '', { kind: 'categories' }), message('TOOL', '', { kind: 'draft', draftId: draft.id }), message('ASSISTANT', 'I prepared a draft request below. Check it, change anything you need, and confirm to create it.')]
  }
  return [message('ASSISTANT', 'Done.')]
}

function answer(method, path, body) {
  calls.push(`${method} ${path}`)
  if (path === '/auth/setup/status') return [200, { available: false }]
  if (path === '/auth/refresh') return [200, { accessToken: 'access', user: employee }]
  if (path === '/settings/features') return [200, features]
  if (path === '/notifications/unread-count') return [200, { unreadCount: 0 }]
  if (path === '/approvals/summary') return [200, { pending: 0, asked: false }]
  if (path === '/ticket-options') return [200, options]
  if (path === '/tickets/summary') return [200, { counts: [0, 0, 0, 0, 0, 0] }]
  if (path === '/assistant/conversations' && method === 'GET')
    return [200, [...conversations.values()].sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt)).map(({ id, title, createdAt, lastMessageAt }) => ({ id, title, createdAt, lastMessageAt }))]
  if (path === '/assistant/conversations' && method === 'POST') {
    const c = { id: uuid(conversations.size + 1), title: null, createdAt: iso(), lastMessageAt: iso(), messages: [], drafts: [] }
    conversations.set(c.id, c)
    return [201, { id: c.id, title: c.title, createdAt: c.createdAt, lastMessageAt: c.lastMessageAt }]
  }
  const conversationMatch = /^\/assistant\/conversations\/([^/]+)(\/messages)?$/.exec(path)
  if (conversationMatch) {
    const c = conversations.get(conversationMatch[1])
    if (!c) return [404, { message: 'Conversation not found' }]
    if (method === 'DELETE') {
      conversations.delete(c.id)
      deleted.push(c.id)
      return [204, null]
    }
    if (method === 'POST' && conversationMatch[2]) {
      sent.push(body)
      if (failNextSend) {
        failNextSend = false
        return [503, { message: 'The assistant is busy. Try again.' }]
      }
      const known = c.messages.find((m) => m.clientMessageId === body.clientMessageId)
      if (body.text.includes('gemini is down')) {
        if (known) c.messages.splice(c.messages.indexOf(known) + 1, 1)
        else c.messages.push({ ...message('USER', body.text), clientMessageId: body.clientMessageId })
        if (sent.filter((item) => item.clientMessageId === body.clientMessageId).length < 3) {
          c.messages.push(message('ASSISTANT', "Sorry, I couldn't answer that just now. Please try again in a moment.", { kind: 'error', code: 'UNAVAILABLE' }))
          return [200, { ...view(c), error: { code: 'UNAVAILABLE' } }]
        }
        c.messages.push(message('ASSISTANT', 'It works again.'))
        return [200, view(c)]
      }
      if (body.text.includes('busy minute')) {
        c.messages.push(message('USER', body.text), message('ASSISTANT', 'The assistant has too many requests this minute.', { kind: 'error' }))
        return [200, { ...view(c), error: { code: 'WAIT', retryAfter: 42 } }]
      }
      c.messages.push(message('USER', body.text), ...reply(c, body.text))
      c.title ??= body.text.slice(0, 80)
      c.lastMessageAt = iso(serial * 1000)
      return [200, view(c)]
    }
    return [200, view(c)]
  }
  const draftMatch = /^\/assistant\/drafts\/([^/]+)\/(confirm|discard|send)$/.exec(path)
  if (draftMatch) {
    const c = [...conversations.values()].find((item) => item.drafts.some((d) => d.id === draftMatch[1]))
    const draft = c?.drafts.find((d) => d.id === draftMatch[1])
    if (!draft) return [404, { message: 'Draft not found' }]
    if (draftMatch[2] === 'discard') {
      discarded.push(draft.id)
      draft.status = 'DISCARDED'
      return [204, null]
    }
    if (draftMatch[2] === 'send') {
      replyBodies.push(body)
      if (replyBodies.length === 1) return [409, { message: 'This request has ended, so nobody can write in it now.' }]
      draft.status = 'SENT'
      draft.payload = { ...draft.payload, text: body.text }
      return [200, { ticketId: 15 }]
    }
    confirmBodies.push(body)
    if (confirmBodies.length === 1) return [400, { message: 'Answer "Laptop model"' }]
    draft.status = 'CREATED'
    draft.ticketId = 321
    c.messages.push(message('TOOL', '', { kind: 'created', ticket: { id: 321, title: body.title } }))
    return [200, { ticketId: 321 }]
  }
  const voteMatch = /^\/assistant\/messages\/([^/]+)\/feedback$/.exec(path)
  if (voteMatch) {
    const rated = [...conversations.values()].flatMap((c) => c.messages).find((m) => m.id === voteMatch[1])
    if (!rated?.canRate) return [404, { message: 'Answer not found' }]
    if (failNextVote) {
      failNextVote = false
      return [503, { message: 'Votes are closed for a moment.' }]
    }
    votes.push(method === 'DELETE' ? null : body)
    rated.feedback = method === 'DELETE' ? null : { helpful: body.helpful, reason: body.reason ?? null }
    return method === 'DELETE' ? [204, null] : [200, rated.feedback]
  }
  return [200, { data: [], items: [], hasMore: false, page: 1, pageSize: 25, total: 0 }]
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
  throw Error(`Timed out: ${label}\n${errors.join('\n').slice(0, 1500)}\n${await lastEvaluate?.("(document.querySelector('dialog[open]')?.innerText ?? document.body?.innerText ?? '').slice(0, 1500)").catch(() => '')}`)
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
  ws.addEventListener('message', async (event) => {
    const data = JSON.parse(event.data)
    if (data.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(data.params.exceptionDetails))
    if (data.method === 'Page.javascriptDialogOpening') {
      errors.push(`dialog opened: ${data.params.message}`)
      await send('Page.handleJavaScriptDialog', { accept: true })
      return
    }
    if (data.method !== 'Fetch.requestPaused') return
    const { requestId, request } = data.params
    const url = new URL(request.url)
    if (url.pathname.startsWith('/socket.io/')) {
      await send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {})
      return
    }
    if (url.origin !== 'http://localhost:8000') {
      errors.push(`unexpected request to ${request.url}`)
      await send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {})
      return
    }
    let status = 204
    let body = null
    try {
      if (request.method !== 'OPTIONS') [status, body] = answer(request.method, url.pathname, request.postData ? JSON.parse(request.postData) : {})
    } catch (error) {
      errors.push(String(error))
      status = 500
    }
    await send('Fetch.fulfillRequest', {
      requestId,
      responseCode: status,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'Access-Control-Allow-Origin', value: ORIGIN },
        { name: 'Access-Control-Allow-Credentials', value: 'true' },
        { name: 'Access-Control-Allow-Headers', value: 'content-type,authorization,x-requested-with' },
        { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,PATCH,DELETE,OPTIONS' },
      ],
      body: Buffer.from(body === null ? '' : JSON.stringify(body)).toString('base64'),
    }).catch(() => {})
  })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Fetch.enable', { patterns: [{ urlPattern: 'http://localhost:8000/*' }] })
  return { send, evaluate, ws }
}

const inDialog = (expression) => `(() => { const dialog = document.querySelector('dialog[open][aria-labelledby]'); if (!dialog) return null; return (${expression})(dialog) })()`
const dialogText = (page) => page.evaluate(inDialog('(d) => d.innerText')).then((value) => value ?? '')
const clickInDialog = (page, label) =>
  page.evaluate(
    inDialog(`(d) => { const b = [...d.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)} && !b.disabled); if (!b) return false; b.click(); return true }`),
  )
const setField = (page, selector, value) =>
  page.evaluate(
    inDialog(`(d) => {
      const field = d.querySelector(${JSON.stringify(selector)});
      if (!field || field.disabled) return false;
      const proto = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }`),
  )
const pressKey = async (page, key, extra = {}) => {
  const codes = { Enter: 13, Escape: 27 }
  const base = { key, code: key, windowsVirtualKeyCode: codes[key], nativeVirtualKeyCode: codes[key], ...extra }
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(key === 'Enter' ? { text: '\r' } : {}) })
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
}
const sendText = async (page, value) => {
  await until(() => setField(page, 'textarea[data-assistant-composer]', value), `composer for "${value}"`)
  await page.evaluate(inDialog('(d) => d.querySelector("textarea[data-assistant-composer]").focus() || true'))
  await pressKey(page, 'Enter')
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

try {
  await until(async () => {
    if (preview.exitCode !== null) throw Error(previewFailure)
    try {
      return (await fetch(ORIGIN)).ok
    } catch {
      return false
    }
  }, 'preview server')
  port = await browser.ready()
  const page = await open()
  const hasButton = () => page.evaluate('!!document.querySelector(\'header button[aria-label="Assistant"]\')')

  await page.send('Page.navigate', { url: `${ORIGIN}/tickets` })
  await until(() => page.evaluate('!!document.querySelector(\'header button[aria-label="Account settings"], header a[aria-label="Account settings"]\')'), 'signed-in header')
  await until(() => calls.includes('GET /settings/features'), 'features loaded')
  await delay(400)
  assert.equal(await hasButton(), false, 'no Assistant button while the switch is off')
  assert(!calls.some((call) => call.includes('/assistant/')), 'no assistant requests while switched off')
  console.log('PASS: the Assistant button is hidden when aiAgent is off')

  features.aiAgent = true
  await page.send('Page.navigate', { url: `${ORIGIN}/tickets` })
  await until(hasButton, 'Assistant button')
  await page.evaluate('document.querySelector(\'header button[aria-label="Assistant"]\').click()')
  await until(() => page.evaluate(inDialog('(d) => d.contains(document.activeElement) && document.getElementById(d.getAttribute("aria-labelledby"))?.textContent === "Conversations"')), 'panel open with focus inside')
  await until(async () => (await dialogText(page)).includes('No conversations yet'), 'empty conversation list')
  await pressKey(page, 'Escape')
  await until(() => page.evaluate('!document.querySelector("dialog[open]") && document.activeElement?.getAttribute("aria-label") === "Assistant"'), 'Escape closes and focus returns to the button')
  console.log('PASS: the panel is a labelled dialog; focus moves in on open, Escape closes it and focus returns to the button')

  await page.evaluate('document.querySelector(\'header button[aria-label="Assistant"]\').click()')
  await until(() => clickInDialog(page, 'New conversation'), 'new conversation')
  await until(() => page.evaluate(inDialog('(d) => document.activeElement === d.querySelector("textarea[data-assistant-composer]")')), 'composer focused')
  assert.equal(await page.evaluate(inDialog('(d) => d.querySelector("textarea[data-assistant-composer]").maxLength')), 2000)
  for (const [label, text] of [['Find a help article', 'Find a help article about '], ['Prepare a new request', 'Prepare a new request: ']]) {
    assert(await clickInDialog(page, label), label)
    await until(async () => (await page.evaluate(inDialog('(d) => d.querySelector("textarea[data-assistant-composer]").value'))) === text, `${label} fills the message box`)
  }
  assert.equal(sent.length, 0, 'a starter never sends anything')
  await setField(page, 'textarea[data-assistant-composer]', 'line one')
  await pressKey(page, 'Enter', { modifiers: 8 })
  assert.equal(sent.length, 0, 'Shift+Enter does not send')
  await sendText(page, 'How do I reset my VPN?')
  await until(async () => (await dialogText(page)).includes('This article explains how to reset the VPN.'), 'reply shown')
  assert.match(sent[0].clientMessageId, UUID)
  assert.equal(sent[0].text, 'How do I reset my VPN?')
  assert.equal(await page.evaluate(inDialog('(d) => d.querySelector(\'a[href="/help/12"]\')?.textContent')), 'Reset your VPN')
  assert.equal(await page.evaluate(inDialog('(d) => d.querySelectorAll(\'a[href="/help/12"]\').length')), 1, 'an article found twice is listed once')
  console.log('PASS: sending shows the reply, and the article link is built from the tool result')
  const source = '[...d.querySelectorAll(\'ul[aria-label="Company documents"] li\')]'
  assert.deepEqual(await page.evaluate(inDialog(`(d) => ${source}.map((li) => [li.innerText.replace(/\\s+/g, ' ').trim(), li.querySelectorAll('a, button').length])`)), [['Remote work policy.pdf Company document', 0]])
  console.log('PASS: a company document is named as a source, without a link')

  const press = (label) => page.evaluate(inDialog(`(d) => { const b = [...d.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(label)}); b?.focus(); b?.click(); return !!b }`))
  const pressed = () => page.evaluate(inDialog('(d) => [...d.querySelectorAll(\'button[aria-pressed="true"]\')].map(b => b.getAttribute("aria-label") || b.textContent.trim())'))
  const becomes = (expected, label) => until(async () => JSON.stringify(await pressed()) === JSON.stringify(expected), label)
  assert.deepEqual(await page.evaluate(inDialog('(d) => [...d.querySelectorAll(\'[role="group"][aria-label="Rate this answer"] button\')].map(b => { const r = b.getBoundingClientRect(); return [b.getAttribute("aria-label"), r.width, r.height] })')), [['Helpful', 44, 44], ['Not helpful', 44, 44]])
  assert(!(await dialogText(page)).includes('Out of date'), 'no reasons before a thumbs down')
  failNextVote = true
  await press('Helpful')
  await until(() => page.evaluate('document.body.textContent.includes("Votes are closed for a moment.")'), 'a refused vote says why')
  assert.deepEqual(await pressed(), [], 'a refused vote is not shown as given')
  await press('Helpful')
  await becomes(['Helpful'], 'thumbs up')
  await press('Not helpful')
  await becomes(['Not helpful'], 'thumbs down')
  assert(await page.evaluate(inDialog('(d) => document.activeElement?.getAttribute("aria-label") === "Not helpful"')), 'focus stays on the button')
  await press('Didn’t answer my question')
  await becomes(['Not helpful', 'Didn’t answer my question'], 'a reason')
  await press('Out of date')
  await becomes(['Not helpful', 'Out of date'], 'another reason')
  await press('Out of date')
  await becomes(['Not helpful'], 'no reason')
  await press('Not helpful')
  await becomes([], 'no vote')
  await press('Helpful')
  await becomes(['Helpful'], 'thumbs up again')
  assert.deepEqual(votes, [{ helpful: true }, { helpful: false }, { helpful: false, reason: 'NOT_ANSWERED' }, { helpful: false, reason: 'OUT_OF_DATE' }, { helpful: false }, null, { helpful: true }])
  console.log('PASS: an answer takes one vote with an optional reason, which can be changed and taken back')

  failNextSend = true
  await sendText(page, 'something weird please')
  await until(async () => (await dialogText(page)).includes('The assistant is busy. Try again.'), 'send error shown')
  assert.equal(await page.evaluate(inDialog('(d) => d.querySelector("textarea[data-assistant-composer]").value')), 'something weird please')
  await until(() => clickInDialog(page, 'Try again'), 'try again')
  await until(async () => (await dialogText(page)).includes('onerror=alert(1)'), 'raw reply shown')
  assert.equal(sent.length, 3)
  assert.equal(sent[1].clientMessageId, sent[2].clientMessageId, 'a retry reuses the clientMessageId')
  assert.notEqual(sent[0].clientMessageId, sent[1].clientMessageId)
  const literal = await dialogText(page)
  assert(literal.includes('<img src=x onerror=alert(1)>'), 'the img tag is shown as text')
  assert(literal.includes('[x](javascript:alert(1))'), 'the markdown link is shown as text')
  assert(literal.includes('<a href="https://evil.test">click</a>'), 'the anchor is shown as text')
  assert.equal(await page.evaluate(inDialog('(d) => d.querySelectorAll("img").length')), 0)
  assert.deepEqual(
    await page.evaluate(inDialog('(d) => [...d.querySelectorAll("a")].map(a => a.getAttribute("href"))')),
    ['/help/12'],
    'the only link is the one from the tool result',
  )
  console.log('PASS: a failed send is retried with the same clientMessageId; model text with HTML and markdown links stays literal text')

  await sendText(page, 'My laptop is broken')
  await until(async () => (await dialogText(page)).includes('Nothing is sent until you create it.'), 'draft card')
  await until(async () => (await dialogText(page)).includes('Choose the affected regions.'), 'regions required')
  const confirmDisabled = () => page.evaluate(inDialog('(d) => [...d.querySelectorAll("button")].find(b => b.textContent.trim() === "Create request")?.disabled'))
  assert.equal(await confirmDisabled(), true, 'Confirm waits for regions')
  assert.equal(await page.evaluate(inDialog('(d) => [...d.querySelectorAll("input")].find(i => i.labels?.[0]?.textContent.includes("Laptop model"))?.value')), 'X1')
  await setField(page, 'section input[id$="-title"]', 'Laptop screen broken')
  await page.evaluate(inDialog('(d) => [...d.querySelectorAll("label")].find(l => l.textContent.trim() === "Beirut").querySelector("input").click() || true'))
  await until(async () => (await confirmDisabled()) === false, 'Confirm enabled')
  await until(() => clickInDialog(page, 'Create request'), 'confirm (refused)')
  await until(async () => (await dialogText(page)).includes('Answer "Laptop model"'), 'server error inline')
  await until(() => clickInDialog(page, 'Create request'), 'confirm')
  await until(async () => (await dialogText(page)).includes('Request #321 created'), 'created message')
  assert.deepEqual(confirmBodies[1], {
    title: 'Laptop screen broken',
    description: 'Screen flickers',
    categoryId: 4,
    formVersionId: 9,
    formAnswers: { model: 'X1' },
    allRegions: false,
    affectedRegionIds: [2],
    allDepartments: true,
    affectedDepartmentIds: [],
  })
  assert(await page.evaluate(inDialog('(d) => !!d.querySelector(\'a[href="/tickets/321"]\')')), 'link to the new request')
  console.log('PASS: the draft card needs regions, shows the server error inline, confirms with the edits and links to the new request')

  await sendText(page, 'another laptop please')
  await until(async () => (await page.evaluate(inDialog('(d) => [...d.querySelectorAll("button")].filter(b => b.textContent.trim() === "Discard").length'))) === 1, 'second draft')
  await until(() => clickInDialog(page, 'Discard'), 'discard')
  await until(async () => (await dialogText(page)).includes('Draft discarded'), 'discarded')
  assert.equal(discarded.length, 1)
  console.log('PASS: discarding a draft marks it discarded')

  await until(() => clickInDialog(page, 'All conversations'), 'back to list')
  await until(async () => (await dialogText(page)).includes('How do I reset my VPN?'), 'conversation listed')
  await until(() => page.evaluate(inDialog('(d) => { const b = d.querySelector(\'button[aria-label^="Delete conversation"]\'); if (!b) return false; b.click(); return true }')), 'delete')
  await until(() => page.evaluate('(() => { const b = [...document.querySelectorAll("dialog[open] button[data-confirm]")].find(b => b.textContent.trim() === "Delete conversation"); b?.click(); return !!b })()'), 'confirm delete')
  await until(async () => (await dialogText(page)).includes('No conversations yet'), 'list empty after delete')
  assert.equal(deleted.length, 1)
  assert.equal(await page.evaluate(inDialog('(d) => d.querySelector(\'[role="status"]\')?.textContent')), 'Deleted')
  console.log('PASS: a conversation can be deleted from the list')

  await until(() => clickInDialog(page, 'New conversation'), 'another conversation')
  await sendText(page, 'busy minute test')
  await until(async () => (await dialogText(page)).includes('Try again in 42 seconds.'), 'seconds to wait')
  assert(!(await dialogText(page)).includes('You can try again in about'), 'no generic limit caption')
  console.log('PASS: when the per-minute share is used up, the panel says how many seconds to wait')

  await sendText(page, 'no home scope, printer is jammed')
  await until(async () => (await dialogText(page)).includes('You have no home region, so choose the affected regions here.'), 'pick regions')
  assert((await dialogText(page)).includes('You have no home department, so choose the affected departments here.'))
  assert.equal(await page.evaluate(inDialog('(d) => [...d.querySelectorAll("section input[type=checkbox]")].filter(i => i.checked).length')), 0, 'nothing pre-selected')
  assert.equal(await confirmDisabled(), true, 'Confirm waits for the picks')
  await page.evaluate(inDialog('(d) => [...d.querySelectorAll("label")].find(l => l.textContent.trim() === "Dubai").querySelector("input").click() || true'))
  assert.equal(await confirmDisabled(), true, 'departments are still missing')
  await page.evaluate(inDialog('(d) => [...d.querySelectorAll("label")].find(l => l.textContent.trim() === "All departments").querySelector("input").click() || true'))
  await until(async () => (await confirmDisabled()) === false, 'Confirm enabled after picking')
  await until(() => clickInDialog(page, 'Create request'), 'confirm picked scope')
  await until(() => confirmBodies.length === 3, 'third confirm sent')
  assert.deepEqual(
    { allRegions: confirmBodies[2].allRegions, affectedRegionIds: confirmBodies[2].affectedRegionIds, allDepartments: confirmBodies[2].allDepartments, affectedDepartmentIds: confirmBodies[2].affectedDepartmentIds },
    { allRegions: false, affectedRegionIds: [5], allDepartments: true, affectedDepartmentIds: [] },
  )
  console.log('PASS: with no home region or department the card pre-selects nothing, and Confirm sends only what the person picked')

  await sendText(page, 'a laptop, no, another thing')
  await until(() => clickInDialog(page, 'Change category'), 'change category')
  await until(() => page.evaluate(inDialog('(d) => document.activeElement === d.querySelector(\'select[id$="-category"]\')')), 'category focused')
  const chooseCategory = (value) =>
    page.evaluate(inDialog(`(d) => { const s = d.querySelector('select[id$="-category"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${value}'); s.dispatchEvent(new Event('change', { bubbles: true })); return true }`))
  await chooseCategory(6)
  await until(async () => (await dialogText(page)).includes('Room *'), 'questions of the new category')
  assert(!(await dialogText(page)).includes('Laptop model'), 'the old question is gone')
  const model = () => page.evaluate(inDialog('(d) => d.querySelector(\'input[id$="-question-model"]\')?.value'))
  assert.equal(await model(), 'X1', 'an answer that fits is kept')
  assert.equal(await confirmDisabled(), true, 'the new required question is open')
  await setField(page, 'input[id$="-question-room"]', 'B 12')
  await page.evaluate(inDialog('(d) => [...d.querySelectorAll("label")].find(l => l.textContent.trim() === "All regions").querySelector("input").click() || true'))
  await until(async () => (await confirmDisabled()) === false, 'ready with the new category')
  await until(() => clickInDialog(page, 'Create request'), 'confirm the new category')
  await until(() => confirmBodies.length === 4, 'category sent')
  assert.deepEqual([confirmBodies[3].categoryId, confirmBodies[3].formVersionId, confirmBodies[3].formAnswers], [6, 14, { model: 'X1', room: 'B 12' }])
  console.log('PASS: changing the category on the card shows its questions and keeps the answers that fit')

  await sendText(page, 'Tell them the model is X1')
  await until(async () => (await dialogText(page)).includes('Reply on #15 Laptop screen flickers'), 'reply card')
  assert.equal(replyBodies.length, 0, 'nothing is sent by preparing')
  assert.equal(await page.evaluate(inDialog('(d) => [...d.querySelectorAll("li")].findLast(li => li.textContent.includes("I prepared a reply below"))?.querySelectorAll("[aria-pressed]").length')), 0, 'a prepared draft has no vote')
  await setField(page, 'section textarea', 'The model is X2.')
  await until(() => clickInDialog(page, 'Send reply'), 'send reply (refused)')
  await until(async () => (await dialogText(page)).includes('This request has ended'), 'refusal inline')
  await page.evaluate(inDialog('(d) => { const b = [...d.querySelectorAll("button")].find(b => b.textContent.trim() === "Send reply"); b.click(); b.click(); return true }'))
  await until(async () => (await dialogText(page)).includes('Reply sent on request #15'), 'reply sent')
  assert.deepEqual(replyBodies, [{ text: 'The model is X2.' }, { text: 'The model is X2.' }], 'a double click sends once')
  assert(await page.evaluate(inDialog('(d) => !!d.querySelector(\'a[href="/tickets/15"]\')')), 'link to the request')
  await sendText(page, 'Tell them never mind')
  await until(() => clickInDialog(page, 'Discard'), 'discard the reply')
  await until(async () => (await dialogText(page)).includes('Reply discarded'), 'reply discarded')
  assert.equal(replyBodies.length, 2)
  console.log('PASS: a prepared reply can be edited, is sent once by the person, and discarding sends nothing')

  await sendText(page, 'gemini is down?')
  const downs = () => sent.filter((item) => item.text === 'gemini is down?')
  const bubbles = () => page.evaluate(inDialog('(d) => [...d.querySelectorAll("li p")].filter(p => p.textContent === "You: gemini is down?").length'))
  await until(async () => (await dialogText(page)).includes("Sorry, I couldn't answer that just now."), 'failure shown')
  assert.equal(await page.evaluate(inDialog('(d) => [...d.querySelectorAll("li")].findLast(li => li.textContent.includes("Sorry, I couldn\'t"))?.querySelectorAll("[aria-pressed]").length')), 0, 'an error has no vote')
  await delay(1500)
  assert.equal(downs().length, 1, 'no automatic retry')
  await until(() => clickInDialog(page, 'Try again'), 'try again once')
  await until(() => downs().length === 2, 'second try')
  await until(() => clickInDialog(page, 'Try again'), 'try again twice')
  await until(async () => (await dialogText(page)).includes('It works again.'), 'answer after trying again')
  assert.equal(new Set(downs().map((item) => item.clientMessageId)).size, 1, 'the same message id each time')
  assert.equal(await bubbles(), 1, 'one copy of the message')
  assert(!(await dialogText(page)).includes("Sorry, I couldn't"), 'the failure is replaced')
  assert.equal(await clickInDialog(page, 'Try again'), false, 'no button after an answer')
  console.log('PASS: Try again sends the same message without typing and leaves one copy')

  await sendText(page, 'What did I ask last week?')
  await until(() => page.evaluate(inDialog('(d) => d.querySelectorAll(\'ul[aria-label="Older conversations"] button\').length === 1')), 'older conversations, without the deleted one')
  console.log('PASS: older conversations are listed, and a deleted one is not')

  assert.equal(await page.evaluate(inDialog('(d) => d.scrollHeight - d.clientHeight')), 0, 'only the messages scroll, not the whole panel')
  assert.deepEqual(errors, [])
  console.log('PASS: no browser errors')
  a11y.finish()
} catch (failure) {
  await saveFailure({ flow: 'assistant', failure, port: browser.port, log: serverLog })
  throw failure
} finally {
  await cleanUp({
    profile: browser.profile,
    prefix: 'eds-assistant-',
    processes: [...browser.processes, preview],
    steps: [() => a11y.finish({ check: false })],
  })
}
