import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createA11y } from './a11y.mjs'
import { cleanUp } from './cleanup.mjs'
import { startBrowser } from './browser.mjs'
import { recordOutput, saveFailure } from './failure-report.mjs'
import { pageCommands } from './page-commands.mjs'
import { assertPrivateStorage, storageAuditScript } from './storage-audit.mjs'

const root = resolve(import.meta.dirname, '..')
const origin = 'http://127.0.0.1:3007'
const markerKey = 'service-desk:auth:v1'
const a11y = createA11y('sign-out', () => 'EMPLOYEE')
const vite = spawn(
  process.execPath,
  [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '3007', '--strictPort'],
  { cwd: root, env: { ...process.env, VITE_API_URL: 'http://127.0.0.1:8000' }, windowsHide: true, stdio: 'pipe' },
)
const serverLog = recordOutput(vite)
const browser = startBrowser({ prefix: 'eds-sign-out-' })

const people = {
  'maya@example.test': { id: 10, displayName: 'Maya', email: 'maya@example.test', role: 'EMPLOYEE' },
  'omar@example.test': { id: 20, displayName: 'Omar', email: 'omar@example.test', role: 'EMPLOYEE' },
}
const errors = []
const sessions = new Map()
let serial = 0
let down = false
let logoutAnswer = null
let refreshDelay = 0
let unanswered = 0
let calls = { refresh: 0, logout: 0, login: 0 }
const resetCalls = () => { calls = { refresh: 0, logout: 0, login: 0 } }
const live = () => [...new Set(sessions.values())].filter((session) => !session.revoked)
const revokeAll = () => sessions.forEach((session) => { session.revoked = true })

function issue(session) {
  const value = `opaque-${++serial}`
  sessions.set(value, session)
  session.cookie = value
  return {
    status: 200,
    body: { accessToken: `access-${serial}`, user: session.user },
    cookie: `refresh_token=${value}; HttpOnly; Path=/auth; SameSite=Lax`,
  }
}

async function answer(method, path, body, cookie) {
  const session = sessions.get(cookie)
  if (path === '/auth/refresh') {
    calls.refresh++
    if (unanswered > 0) {
      unanswered--
      return new Promise(() => {})
    }
    if (refreshDelay) await delay(refreshDelay)
    if (!session || session.revoked || session.cookie !== cookie) return { status: 401 }
    return issue(session)
  }
  if (path === '/auth/login') {
    calls.login++
    return issue({ user: people[body.email], revoked: false })
  }
  if (path === '/auth/logout') {
    calls.logout++
    if (logoutAnswer) return logoutAnswer
    if (!cookie) return { status: 400, body: { message: 'Refresh token is required' } }
    if (session) session.revoked = true
    return { status: 201, body: {}, cookie: 'refresh_token=; Path=/auth; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly' }
  }
  if (path === '/auth/setup/status') return { status: 200, body: { available: false } }
  if (path === '/auth/sessions')
    return { status: 200, body: [{ id: 'current', current: true, deviceLabel: 'Chrome', createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString() }] }
  if (path === '/users/profile/line-managers') return { status: 200, body: { primary: null, secondary: [] } }
  if (path === '/approvals/summary') return { status: 200, body: { pending: 0, asked: false } }
  if (path === '/notifications/unread-count') return { status: 200, body: { unreadCount: 0 } }
  if (path === '/probe') return { status: 401 }
  if (path === '/privacy')
    return {
      status: 200,
      body: {
        contact: { name: 'Data Office', email: 'privacy@example.test' },
        retention: { anonymizeAfterDays: 730, deleteAnonymizedAfterDays: null, attachmentsAfterDays: 365, assistantAfterDays: 90, auditAfterDays: 730 },
        services: { cloudStorage: false, cloudBackups: false, ai: false, email: true },
        backups: { dailyDays: 7, weeklyDays: 28 },
      },
    }
  return { status: 200, body: { data: [], items: [], hasMore: false, page: 1, pageSize: 25, total: 0 } }
}

let port
let lastEvaluate
async function until(check, label, scan = false) {
  const end = Date.now() + 60_000
  for (let attempt = 0; attempt < 300 && Date.now() < end; attempt++) {
    if (await Promise.resolve(check()).catch(() => false)) {
      if (scan) await a11y.scan(lastEvaluate)
      return
    }
    await delay(50)
  }
  throw Error(`Timed out: ${label}`)
}

const pages = []
async function open(path) {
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
    if (data.method !== 'Fetch.requestPaused') return
    const { requestId, request } = data.params
    const path = new URL(request.url).pathname
    if (down) {
      if (path === '/auth/logout' && request.method === 'POST') calls.logout++
      if (path === '/auth/refresh' && request.method === 'POST') calls.refresh++
      await send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' }).catch(() => {})
      return
    }
    let result = { status: 204 }
    if (request.method !== 'OPTIONS') {
      const cookie = /refresh_token=([^;]+)/.exec(request.headers.Cookie ?? request.headers.cookie ?? '')?.[1]
      result = await answer(request.method, path, request.postData ? JSON.parse(request.postData) : {}, cookie)
    }
    await send('Fetch.fulfillRequest', {
      requestId,
      responseCode: result.status,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'Access-Control-Allow-Origin', value: origin },
        { name: 'Access-Control-Allow-Credentials', value: 'true' },
        { name: 'Access-Control-Allow-Headers', value: 'content-type,authorization,x-requested-with' },
        { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,PATCH,DELETE,OPTIONS' },
        { name: 'Access-Control-Expose-Headers', value: 'Retry-After' },
        ...(result.retryAfter ? [{ name: 'Retry-After', value: String(result.retryAfter) }] : []),
        ...(result.cookie ? [{ name: 'Set-Cookie', value: result.cookie }] : []),
      ],
      body: Buffer.from(JSON.stringify(result.body ?? {})).toString('base64'),
    }).catch(() => {})
  })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: storageAuditScript })
  await send('Fetch.enable', { patterns: [{ urlPattern: 'http://127.0.0.1:8000/*' }] })
  const page = {
    evaluate,
    text: () => evaluate('document.body.innerText'),
    path: () => evaluate('location.pathname + location.search'),
    has: async (words) => (await evaluate('document.body.innerText')).includes(words),
    go: async (to, app = true) => {
      await send('Page.navigate', { url: `${origin}${to}` })
      if (!app) return until(() => evaluate(`location.pathname === ${JSON.stringify(to)} && document.readyState === 'complete'`), `open ${to}`)
      await until(() => evaluate(`document.readyState === 'complete' && !!document.querySelector('#root')?.childElementCount`), `open ${to}`)
    },
    reload: async () => {
      await evaluate('window.beforeReload = true')
      await send('Page.reload')
      await until(() => evaluate(`!window.beforeReload && document.readyState === 'complete' && !!document.querySelector('#root')?.childElementCount`), 'reload')
    },
    click: (label) =>
      evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find(b => (b.textContent.trim() === ${JSON.stringify(label)} || b.getAttribute('aria-label') === ${JSON.stringify(label)}) && !b.disabled);
        button?.click();
        return !!button;
      })()`),
    front: () => send('Page.bringToFront'),
    close: () => send('Page.close').catch(() => {}),
  }
  pages.push(ws)
  if (path) await page.go(path)
  return page
}

const loginText = 'Use your company email and password.'
const unfinishedText = "We couldn't finish signing you out"
const marker = (page) => page.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(markerKey)}))`)
const user = (page) => page.evaluate("import('/src/store/store.ts').then(({ store }) => store.getState().auth.user?.id ?? null)")
const draft = async (page) => [
  await page.evaluate("sessionStorage.getItem('requestDraft')"),
  await page.evaluate("import('/src/store/store.ts').then(({ store }) => store.getState().requestDraft.values)"),
]
const saveDraft = (page, ownerId) =>
  page.evaluate(`import('/src/store/requestDraftSlice.ts').then(({ saveRequestDraft }) => import('/src/store/store.ts').then(({ store }) => { store.dispatch(saveRequestDraft({ ownerId: ${ownerId}, values: { title: 'Sensitive draft', description: 'Private' } })) }))`)
const signIn = async (page, email) => {
  await until(() => page.evaluate(`(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const fields = [['email', ${JSON.stringify(email)}], ['password', 'fixture']];
    if (!fields.every(([name]) => document.querySelector('input[name="' + name + '"]'))) return false;
    for (const [name, value] of fields) {
      const input = document.querySelector('input[name="' + name + '"]');
      set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  })()`), 'sign-in form')
  await until(() => page.click('Sign in'), 'sign-in button')
}
const quiet = async (page) => {
  let calm = 0
  await until(async () => {
    const busy = await page.evaluate('navigator.locks.query().then(({ held, pending }) => held.length + pending.length)')
    const { kind } = await marker(page)
    calm = busy === 0 && kind === 'session' ? calm + 1 : 0
    return calm >= 6
  }, 'no session work in progress')
}
const signedInAs = (page, id) => until(async () => (await user(page)) === id, `signed in as ${id}`)
const start = async (page, email, path) => {
  revokeAll()
  if ((await page.evaluate('location.origin')) !== origin) await page.go('/privacy')
  await page.evaluate(`localStorage.removeItem(${JSON.stringify(markerKey)})`)
  await page.go('/login')
  await signIn(page, email)
  await signedInAs(page, people[email].id)
  await page.go(path)
  await signedInAs(page, people[email].id)
  await until(() => page.evaluate("!!document.querySelector('button.sign-out')"), 'workspace')
}

const staleMarker = (page) =>
  page.evaluate(`(() => {
    const key = ${JSON.stringify(markerKey)};
    const read = Storage.prototype.getItem, write = Storage.prototype.setItem;
    const old = localStorage.getItem(key);
    const restore = () => { Storage.prototype.getItem = read; Storage.prototype.setItem = write };
    Storage.prototype.getItem = function (name) { return name === key ? old : read.call(this, name) };
    Storage.prototype.setItem = function (name, value) { if (name === key) restore(); return write.call(this, name, value) };
    return JSON.parse(old).kind;
  })()`)
const signOutNow = (page) => page.evaluate("import('/src/services/auth.service.ts').then((auth) => { void auth.logout() })")
const signInNow = (page, email) =>
  page.evaluate(`import('/src/services/auth.service.ts').then((auth) => auth.login({ email: ${JSON.stringify(email)}, password: 'fixture' })).then(() => true)`)

try {
  await until(async () => (await fetch(origin)).ok, 'vite')
  port = await browser.ready()
  const a = await open()
  await start(a, 'maya@example.test', '/profile')
  const b = await open('/tickets')
  await signedInAs(b, 10)

  await a.front()
  resetCalls()
  await a.click('Sign out')
  await until(() => a.has(loginText), 'login after a normal sign-out')
  await until(() => a.has('You have been signed out'), 'confirmed message')
  await until(() => b.has(loginText), 'other tab signed out')
  assert.equal(await b.has('You have been signed out'), false, 'only one tab shows the message')
  assert.equal(calls.logout, 1)
  assert.equal(live().length, 0)
  assert.equal((await marker(a)).reason, 'left')
  await signIn(a, 'omar@example.test')
  await until(async () => (await a.path()) === '/dashboard', 'next person starts on the dashboard')
  await until(async () => (await b.path()) === '/dashboard', 'the other tab too')
  console.log('PASS: normal sign-out confirms once, clears both tabs, and the next person starts on the dashboard')

  await start(a, 'maya@example.test', '/profile')
  await signedInAs(b, 10)
  await saveDraft(a, 10)
  await saveDraft(b, 10)
  assert.match((await draft(a))[0], /Sensitive draft/)
  assert.match((await draft(b))[0], /Sensitive draft/)
  down = true
  resetCalls()
  const atOnce = await a.evaluate(`Promise.all([import('/src/store/store.ts'), import('/src/services/api.ts')]).then(([{ store }, api]) => {
    document.querySelector('button.sign-out').click();
    const state = store.getState();
    return { user: state.auth.user, token: api.getAccessToken(), values: state.requestDraft.values, stored: sessionStorage.getItem('requestDraft') };
  })`)
  assert.deepEqual(atOnce, { user: null, token: null, values: null, stored: null }, 'account and draft are gone in the same step as the click')
  await until(() => a.has(unfinishedText), 'unfinished page', true)
  assert(await a.has("The server can't be reached. Keep this page open or try again."))
  assert.equal(await a.evaluate("!!document.querySelector('.app-shell')"), false, 'protected page is gone')
  await until(async () => (await user(b)) === null && !(await b.evaluate("!!document.querySelector('.app-shell')")), 'other tab hidden')
  await b.front()
  await until(() => b.has(unfinishedText), 'other tab explains it')
  assert.deepEqual(await draft(a), [null, null])
  assert.deepEqual(await draft(b), [null, null])
  assert.equal(await a.has('You have been signed out'), false)
  assert.equal((await marker(a)).reason, 'leaving')
  await assertPrivateStorage(a.evaluate)
  await a.front()
  for (const page of [a, b]) {
    await page.reload()
    await until(() => page.has(unfinishedText), 'still unfinished after a reload')
    assert.deepEqual(await draft(page), [null, null], 'draft stays gone after a reload')
  }
  await a.go('/login')
  await until(() => a.has(unfinishedText), 'login page does not open the account')
  await a.go('/privacy')
  assert.equal(await a.has(unfinishedText), false, 'public pages stay open')
  await a.go('/profile')
  await until(() => a.has(unfinishedText), 'unfinished on a protected page')
  assert.equal(calls.refresh, 0, 'nothing tries to restore the session')
  assert.equal(live().length, 1)
  down = false
  await until(() => a.has(loginText), 'finished by itself', true)
  await until(() => b.has(loginText), 'other tab finished')
  assert.equal(live().length, 0, 'the server session ended')
  await a.reload()
  await until(() => a.has(loginText), 'stays signed out')
  assert.equal(calls.refresh, 0)
  await signIn(a, 'omar@example.test')
  await signedInAs(a, 20)
  await signedInAs(b, 20)
  assert.equal((await draft(a))[1], null)
  assert.equal((await draft(b))[1], null, 'the next person never sees the draft')
  assert.equal(await a.path(), '/dashboard')
  console.log('PASS: server down: account and draft vanish at once in both tabs, reloads never restore, and it finishes by itself')

  await start(a, 'maya@example.test', '/profile/security')
  await until(() => a.evaluate("!!document.querySelector('.session-current-logout')"), 'your sessions')
  down = true
  await a.evaluate("document.querySelector('.session-current-logout').click()")
  await until(() => a.evaluate("(() => { const b = document.querySelector('dialog[open] button[data-confirm]'); b?.click(); return !!b })()"), 'confirmation')
  await until(() => a.has(unfinishedText), 'unfinished from Your sessions')
  down = false
  await until(() => a.click('Try again'), 'try again')
  await until(() => a.has('You have been signed out'), 'finished from the button')
  assert.equal(live().length, 0)
  console.log('PASS: Your sessions behaves the same and Try again finishes it')

  for (const next of ['omar@example.test', 'maya@example.test']) {
    await start(a, 'maya@example.test', '/profile')
    const old = live()[0]
    logoutAnswer = { status: 403, body: { message: 'Forbidden' } }
    await a.click('Sign out')
    await until(() => a.has('The server had a problem.'), 'server problem page')
    await a.reload()
    await until(() => a.has('The server had a problem.'), 'refused again after a reload')
    const before = calls.logout
    await until(() => calls.logout > before, 'still retrying')
    assert(await a.click('Go to sign in'))
    await signIn(a, next)
    await signedInAs(a, people[next].id)
    assert.equal(await a.path(), '/dashboard')
    assert.equal((await marker(a)).kind, 'session')
    logoutAnswer = null
    resetCalls()
    await a.evaluate("window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('focus'))")
    await delay(2600)
    assert.equal(calls.logout, 0, 'no late retry')
    assert.equal(await user(a), people[next].id)
    assert(live().some((session) => session !== old && session.user.id === people[next].id))
    revokeAll()
  }
  console.log('PASS: a refusal that never clears still lets the same or another person sign in, and no late retry ends their session')

  await start(a, 'maya@example.test', '/profile')
  const previous = live()[0]
  down = true
  await a.click('Sign out')
  await until(() => a.has(unfinishedText), 'unfinished before a new sign-in')
  await until(() => a.click('Go to sign in'), 'go to sign in')
  await until(() => a.has("Can't reach the server. Check your connection and try again."), 'login page message', true)
  down = false
  await a.click('Try again')
  await signIn(a, 'omar@example.test')
  await signedInAs(a, 20)
  assert.equal(previous.revoked, true, 'the old session is ended first')
  assert.equal(live().length, 1)
  console.log('PASS: signing in after an unfinished sign-out ends the old session and keeps the new one; the login page says when the server is unreachable')

  await start(a, 'maya@example.test', '/profile')
  await quiet(a)
  refreshDelay = 800
  resetCalls()
  await a.evaluate("import('/src/services/api.ts').then((api) => { void api.refreshSession().catch(() => {}) })")
  await until(() => calls.refresh === 1, 'refresh in progress')
  await a.click('Sign out')
  assert.equal(await user(a), null, 'no wait for the refresh')
  await until(() => a.has('You have been signed out'), 'signed out after the refresh')
  refreshDelay = 0
  assert.equal(await user(a), null)
  assert.equal(live().length, 0, 'the refreshed cookie was ended too')
  console.log('PASS: signing out during a slow refresh is immediate and the refresh cannot undo it')

  for (const status of [400, 401]) {
    await start(a, 'maya@example.test', '/profile')
    logoutAnswer = { status, body: { message: 'Already gone' } }
    await a.click('Sign out')
    await until(() => a.has('You have been signed out'), `${status} counts as signed out`)
    logoutAnswer = null
    revokeAll()
  }
  await start(a, 'maya@example.test', '/profile')
  logoutAnswer = { status: 429, body: { message: 'Slow down' }, retryAfter: 4 }
  resetCalls()
  await a.click('Sign out')
  await until(() => a.has('The server had a problem.'), 'busy server')
  logoutAnswer = null
  const refused = Date.now()
  await a.evaluate("window.dispatchEvent(new Event('online'))")
  await until(() => calls.logout > 1, 'retry after the wait')
  assert(Date.now() - refused > 3000, 'waits as long as the server asked')
  await until(() => a.has(loginText), 'finished after the wait')
  console.log('PASS: 400 and 401 count as signed out; 429 waits as long as the server asks')

  for (const [email, expected] of [['maya@example.test', '/profile'], ['omar@example.test', '/dashboard']])
    for (const reload of [false, true]) {
      await start(a, 'maya@example.test', '/profile')
      revokeAll()
      if (reload) await a.reload()
      else await a.evaluate("import('/src/services/api.ts').then((api) => api.default.get('/probe').catch(() => {}))")
      await until(() => a.has(loginText), 'login after expiry')
      await a.reload()
      await signIn(a, email)
      await until(async () => (await a.path()) === expected, `${email} lands on ${expected}`)
    }
  revokeAll()
  const link = await open('/profile')
  await signIn(link, 'omar@example.test')
  await until(async () => (await link.path()) === '/profile', 'a link in a new tab still works')
  await link.close()
  console.log('PASS: after an expired session only the same person returns to the page; links in a new tab still work')

  for (const old of [
    { id: 'old-out', kind: 'out' },
    { id: 'old-network', kind: 'network', until: 1 },
    { id: 'old-pending', kind: 'pending' },
    { id: 'future', kind: 'session', v: 3 },
    { id: 'strange', kind: 'something-new' },
    'not json',
  ]) {
    await start(a, 'maya@example.test', '/profile')
    await a.go('/privacy')
    await b.go('/privacy')
    await signedInAs(a, 10)
    await signedInAs(b, 10)
    await quiet(a)
    await a.evaluate(`localStorage.setItem(${JSON.stringify(markerKey)}, ${JSON.stringify(typeof old === 'string' ? old : JSON.stringify(old))})`)
    resetCalls()
    await a.go('/profile')
    await until(() => a.has(loginText), `not restored from ${JSON.stringify(old)}`)
    assert.equal(calls.refresh, 0)
    assert.equal(live().length, 0, 'the leftover session was ended')
  }
  await start(a, 'maya@example.test', '/profile')
  await a.evaluate(`localStorage.setItem(${JSON.stringify(markerKey)}, JSON.stringify({ id: 'old-session', kind: 'session' }))`)
  await a.reload()
  await signedInAs(a, 10)
  console.log('PASS: old, newer or damaged markers never restore a session; a signed-in person stays signed in through an update')

  await start(a, 'maya@example.test', '/profile')
  await b.go('/tickets')
  await signedInAs(b, 10)
  await quiet(a)
  resetCalls()
  assert.equal(await staleMarker(b), 'session')
  await signOutNow(a)
  await until(async () => calls.logout === 1 && live().length === 0 && (await marker(a)).reason === 'left', 'first tab finished')
  assert.equal(await user(b), 10, 'the second tab still shows the ended session')
  await signOutNow(b)
  assert.equal(await user(b), null, 'hidden at once')
  await until(async () => (await marker(a)).reason === 'left' && (await b.has(loginText)), 'second tab finished')
  await delay(600)
  assert.equal(calls.logout, 1, 'the session that already ended is not signed out twice')
  console.log('PASS: a tab that sees the sign-out late does not send a second one')

  for (const late of [false, true]) {
    await start(a, 'maya@example.test', '/profile')
    await b.go('/tickets')
    await signedInAs(b, 10)
    await quiet(a)
    resetCalls()
    if (late) assert.equal(await staleMarker(b), 'session')
    await signOutNow(a)
    await until(() => live().length === 0 && calls.logout === 1, 'old session ended')
    await signInNow(a, 'omar@example.test')
    assert.equal(live().length, 1)
    if (!late) await signedInAs(b, 20)
    await signOutNow(b)
    await until(() => calls.logout === 2 && live().length === 0, `two tabs: the new session ends on the server${late ? ', seen late' : ''}`)
    await until(async () => (await user(a)) === null && (await user(b)) === null, 'both tabs signed out')
  }
  await b.go('/privacy')
  await start(a, 'maya@example.test', '/profile')
  await quiet(a)
  resetCalls()
  for (let round = 1; round <= 3; round++) {
    await signOutNow(a)
    await until(() => calls.logout === round * 2 - 1 && live().length === 0, 'old session ended')
    await signInNow(a, 'omar@example.test')
    assert.equal(live().length, 1)
    await signOutNow(a)
    await until(() => calls.logout === round * 2 && live().length === 0, 'one tab: the new session ends on the server')
    await signInNow(a, 'maya@example.test')
  }
  await signOutNow(a)
  await until(() => live().length === 0, 'signed out')
  console.log('PASS: a new sign-in followed straight away by a sign-out always ends the new session, in one tab and in two')

  const interrupted = async (page, times = 1) => {
    unanswered = times
    resetCalls()
    for (let time = 1; time <= times; time++) {
      await page.evaluate('location.reload()')
      await until(async () => calls.refresh === time && (await marker(page))?.kind === 'pending', 'session check running')
    }
  }
  const neverSignedIn = async (page, label) => {
    for (let look = 0; look < 12; look++) {
      const seen = await page.evaluate(`import('/src/store/store.ts').then(({ store }) => ({ user: store.getState().auth.user, shell: !!document.querySelector('.app-shell') }))`).catch(() => null)
      if (seen) assert.deepEqual(seen, { user: null, shell: false }, label)
      await delay(50)
    }
  }
  const unable = 'Unable to connect'

  await start(a, 'maya@example.test', '/profile')
  for (const times of [1, 2, 3]) {
    await quiet(a)
    await interrupted(a, times)
    await a.reload()
    await signedInAs(a, 10)
    assert.equal(await a.path(), '/profile')
    assert.equal(await a.has(unable), false)
    assert.equal(calls.refresh, times + 1, 'one new check after the reload')
    assert.equal((await marker(a)).kind, 'session')
  }
  console.log('PASS: reloading once or several times during the session check keeps a signed-in person signed in')

  for (const forgotten of [false, true]) {
    revokeAll()
    if (forgotten) await a.evaluate(`localStorage.removeItem(${JSON.stringify(markerKey)})`)
    await interrupted(a, 2)
    await a.reload()
    await until(() => a.has(loginText), 'sign-in form after an interrupted check')
    await neverSignedIn(a, 'a signed-out person stays signed out')
    assert.equal(await a.has(unable), false)
    await a.reload()
    await until(() => a.has(loginText), 'still the sign-in form')
    await start(a, 'maya@example.test', '/profile')
    await quiet(a)
  }
  console.log('PASS: reloading during the session check shows the sign-in form to a signed-out person')

  await b.go('/privacy')
  await start(a, 'maya@example.test', '/profile')
  await b.go('/tickets')
  await signedInAs(b, 10)
  await quiet(a)
  await interrupted(a)
  assert.equal(await user(b), 10, 'the open tab keeps its session')
  await a.reload()
  await signedInAs(a, 10)
  await signedInAs(b, 10)
  await quiet(a)
  await interrupted(a)
  await b.evaluate('location.reload()')
  await delay(400)
  assert.equal(calls.refresh, 1, 'the second tab waits for the first')
  await a.reload()
  await signedInAs(a, 10)
  await signedInAs(b, 10)
  assert.equal(live().length, 1)
  assert.equal(await a.has(unable), false)
  assert.equal(await b.has(unable), false)
  await quiet(a)
  await interrupted(a)
  const other = await open()
  await other.go('/tickets')
  await a.close()
  await signedInAs(other, 10)
  await signedInAs(b, 10)
  await other.close()
  console.log('PASS: tabs opened or reloaded during another tab\'s session check wait, then share one session')

  const c = await open('/privacy')
  await b.go('/privacy')
  await start(c, 'maya@example.test', '/profile')
  await quiet(c)
  down = true
  await c.reload()
  await until(() => c.has(unable), 'server unreachable')
  down = false
  await delay(2100)
  assert(await c.click('Try again'))
  await signedInAs(c, 10)
  await quiet(c)
  down = true
  await c.reload()
  await until(() => c.has(unable), 'server unreachable again')
  down = false
  await delay(2100)
  await interrupted(b)
  await b.go('/favicon.svg', false)
  assert.equal((await marker(c)).kind, 'pending')
  assert(await c.click('Try again'))
  await signedInAs(c, 10)
  console.log('PASS: Try again checks the session again, also after another page was closed during its check')

  await b.go('/tickets')
  await signedInAs(b, 10)
  await quiet(c)
  await c.front()
  resetCalls()
  await c.click('Sign out')
  await c.reload()
  await neverSignedIn(c, 'signing out and reloading')
  await until(async () => (await c.has(loginText)) && live().length === 0, 'signed out after a reload')
  await until(() => b.has(loginText), 'the other tab too')
  assert.equal(calls.refresh, 0, 'no session check after signing out')

  await start(c, 'maya@example.test', '/profile')
  await quiet(c)
  resetCalls()
  unanswered = 1
  await c.evaluate("import('/src/services/api.ts').then((api) => { void api.refreshSession().catch(() => {}) })")
  await until(async () => calls.refresh === 1 && (await marker(c)).kind === 'pending', 'check running')
  await c.click('Sign out')
  assert.equal((await marker(c)).reason, 'leaving')
  await c.reload()
  await neverSignedIn(c, 'signing out during a check and reloading')
  await until(async () => (await c.has(loginText)) && live().length === 0, 'the session ended on the server')
  assert.equal(calls.refresh, 1, 'the check is not repeated')

  await c.evaluate(`localStorage.setItem(${JSON.stringify(markerKey)}, JSON.stringify({ id: 'left-behind', kind: 'pending', v: 2 }))`)
  await c.reload()
  await until(() => c.has(loginText), 'the server refuses the ended session')
  await neverSignedIn(c, 'a mark left behind after signing out')
  console.log('PASS: a reload straight after signing out, or during a check, never signs the person back in')

  assert.deepEqual(errors, [])
  a11y.finish()
  console.log('PASS: no browser errors')
} catch (failure) {
  await saveFailure({ flow: 'sign-out', failure, port: browser.port, log: serverLog })
  throw failure
} finally {
  await cleanUp({
    profile: browser.profile,
    prefix: 'eds-sign-out-',
    processes: [...browser.processes, vite],
    steps: [() => a11y.finish({ check: false }), () => pages.forEach((ws) => ws.close())],
  })
}
