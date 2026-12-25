import { captureMatrix } from './visual-stabilization.mjs'
import { assertPrivateStorage, storageAuditScript } from './storage-audit.mjs'
import assert from 'node:assert/strict'
import { createA11y } from './a11y.mjs'
import { cleanUp } from './cleanup.mjs'
import { startBrowser } from './browser.mjs'
import { recordOutput, saveFailure } from './failure-report.mjs'
import { createDroppedRequests, droppedRequestsSettled } from './dropped-requests.mjs'
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
const root = resolve(import.meta.dirname, '..')
const a11y = createA11y('session', () => 'EMPLOYEE')
/** The page a step last looked at: scanned once the step's wait succeeds. */
let lastEvaluate
const vite = spawn(
  process.execPath,
  [
    join(root, 'node_modules/vite/bin/vite.js'),
    '--host',
    '127.0.0.1',
    '--port',
    '3001',
    '--strictPort',
  ],
  {
    cwd: root,
    env: { ...process.env, VITE_API_URL: 'http://127.0.0.1:8000' },
    windowsHide: true,
    stdio: 'pipe',
  },
)
const serverLog = recordOutput(vite)
const browser = startBrowser({ prefix: 'eds-multitab-' })
const clients = []
const errors = []
let passwordFailure = false, passwordRequests = 0
const user = {
  id: 10,
  displayName: 'Maya',
  email: 'maya@example.test',
  role: 'EMPLOYEE',
}
let sessionRows = [
  { id: 'current-session', current: true, deviceLabel: 'Chrome on Windows', createdAt: '2026-09-27T10:00:00Z', lastUsedAt: '2026-09-27T11:00:00Z' },
  { id: 'remote-session', current: false, deviceLabel: null, createdAt: '2026-09-26T10:00:00Z', lastUsedAt: '2026-09-26T11:00:00Z' },
  { id: 'another-session', current: false, deviceLabel: 'Browser on unknown platform', createdAt: '2026-09-26T10:00:00Z', lastUsedAt: '2026-09-26T11:00:00Z' },
]
let refreshCookie = null
let throttled = false, loginCount = 0
let holding = null,
  blockRefresh = false,
  heldRequest = null,
  closing = false
let port,
  count = 0,
  active = 0,
  peak = 0,
  logouts = 0,
  token = 0,
  rejection = false,
  offline = false
async function until(check, label) {
  for (let i = 0; i < 150; i++) {
    if (await check()) {
      await a11y.scan(lastEvaluate)
      return
    }
    await delay(100)
  }
  throw Error(`Timed out: ${label}`)
}
async function browserCommand(method, params = {}) {
  const version = await (
    await fetch(`http://127.0.0.1:${port}/json/version`)
  ).json()
  const ws = new WebSocket(version.webSocketDebuggerUrl)
  await new Promise((resolve) =>
    ws.addEventListener('open', resolve, { once: true }),
  )
  try {
    return await new Promise((resolve, reject) => {
      ws.addEventListener('message', (event) => {
        const data = JSON.parse(event.data)
        if (data.id === 1)
          data.error
            ? reject(Error(JSON.stringify(data.error)))
            : resolve(data.result)
      })
      ws.send(JSON.stringify({ id: 1, method, params }))
    })
  } finally {
    ws.close()
  }
}
async function page(source = '', contextId = null) {
  let target
  if (contextId) {
    const created = await browserCommand('Target.createTarget', {
      url: 'about:blank',
      browserContextId: contextId,
    })
    const targets = await (
      await fetch(`http://127.0.0.1:${port}/json/list`)
    ).json()
    target = targets.find((item) => item.id === created.targetId)
  } else
    target = await (
      await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
        method: 'PUT',
      })
    ).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) =>
    ws.addEventListener('open', resolve, { once: true }),
  )
  let serial = 0
  const pending = new Map()
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++serial
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(Error(method))
      }, 25000)
      pending.set(id, { resolve, reject, timer })
      ws.send(JSON.stringify({ id, method, params }))
    })
  const evaluate = async (expression) => {
    lastEvaluate = evaluate
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    if (result.exceptionDetails)
      throw Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const droppedRequests = createDroppedRequests()
  ws.addEventListener('message', async (event) => {
    const data = JSON.parse(event.data)
    droppedRequests.observe(data)
    if (data.id) {
      const item = pending.get(data.id)
      if (!item) return
      clearTimeout(item.timer)
      pending.delete(data.id)
      if (data.error) item.reject(Error(JSON.stringify(data.error)))
      else item.resolve(data.result)
      return
    }
    if (data.method === 'Runtime.exceptionThrown')
      errors.push(data.params.exceptionDetails)
    if (data.method !== 'Fetch.requestPaused') return
    const { requestId, request } = data.params
    let status = 200,
      body = {},
      cookie
    const path = new URL(request.url).pathname
    try {
      if (request.method !== 'OPTIONS') {
        if (
          contextId &&
          ['/auth/refresh', '/auth/login', '/probe'].includes(path)
        ) {
          body =
            path === '/probe'
              ? {}
              : { accessToken: 'independent-device-access', user }
          cookie = 'refresh=independent-opaque; HttpOnly; Path=/; SameSite=Lax'
        } else if (path === '/auth/refresh') {
          count++
          active++
          peak = Math.max(peak, active)
          if (refreshCookie)
            assert.equal(
              request.headers.Cookie ?? request.headers.cookie,
              refreshCookie,
              'request must consume the latest rotated HttpOnly cookie',
            )
          await delay(150)
          await holding
          if (blockRefresh) {
            heldRequest = requestId
            active--
            return
          }
          active--
          if (offline) {
            await send('Fetch.failRequest', {
              requestId,
              errorReason: 'InternetDisconnected',
            })
            return
          }
          if (throttled) {
            status = 429
            body = { message: 'Too many requests. Please wait and try again.' }
          } else if (rejection) status = 401
          else {
            token++
            body = { accessToken: `access-${token}`, user }
            refreshCookie = `refresh=opaque-${token}`
            cookie = `${refreshCookie}; HttpOnly; Path=/; SameSite=Lax`
          }
        } else if (path === '/auth/setup/status') {
          body = { available: false }
        } else if (path === '/auth/login') {
          loginCount++
          if (throttled) {
            status = 429
            body = { message: 'Too many requests. Please wait and try again.' }
          } else {
          rejection = false
          token++
          body = { accessToken: `access-${token}`, user }
          refreshCookie = `refresh=opaque-${token}`
          cookie = `${refreshCookie}; HttpOnly; Path=/; SameSite=Lax`
          }
        } else if (path === '/auth/sessions') {
          body = sessionRows
        } else if (path === '/auth/sessions/logout-others') {
          sessionRows = sessionRows.filter(row => row.current)
        } else if (path.startsWith('/auth/sessions/') && request.method === 'DELETE') {
          sessionRows = sessionRows.filter(row => row.id !== path.split('/').pop())
        } else if (path === '/auth/password') {
          passwordRequests++
          if (passwordFailure) { status = 400; body = { message: 'Current password is incorrect.' } }
          else { rejection = true; body = { message: 'Password updated' } }
        } else if (path === '/auth/logout') {
          logouts++
          rejection = true
        } else if (path === '/probe') {
          status =
            request.headers.Authorization === `Bearer access-${token}` &&
            !rejection
              ? 200
              : 401
        } else if (path === '/profile') body = user
        else if (path === '/users/profile/line-managers')
          body = { primary: null, secondary: [] }
        else if (path === '/approvals/summary')
          body = { pending: 0, asked: false }
        else if (path === '/notifications/unread-count')
          body = { unreadCount: 0 }
        else
          body = { data: [], items: [], hasMore: false, page: 1, pageSize: 25 }
      }
      await send('Fetch.fulfillRequest', {
        requestId,
        responseCode: status,
        responseHeaders: [
          { name: 'Content-Type', value: 'application/json' },
          {
            name: 'Access-Control-Allow-Origin',
            value: 'http://127.0.0.1:3001',
          },
          { name: 'Access-Control-Allow-Credentials', value: 'true' },
          {
            name: 'Access-Control-Allow-Headers',
            value: 'content-type,authorization,x-requested-with',
          },
          { name: 'Access-Control-Allow-Methods', value: 'GET,POST,DELETE,OPTIONS' },
          ...(cookie ? [{ name: 'Set-Cookie', value: cookie }] : []),
        ],
        body: Buffer.from(JSON.stringify(body)).toString('base64'),
      })
    } catch (error) {
      if (!closing && ws.readyState === WebSocket.OPEN)
        if (!(await droppedRequests.wasDropped(data.params, error)))
          errors.push(`${request.method} ${request.url}: ${error}`)
    }
  })
  await send('Network.enable')
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: storageAuditScript })
  if (source) await send('Page.addScriptToEvaluateOnNewDocument', { source })
  await send('Fetch.enable', {
    patterns: [{ urlPattern: 'http://127.0.0.1:8000/*' }],
  })
  const client = { send, evaluate, ws, target }
  clients.push(client)
  await send('Page.navigate', { url: 'http://127.0.0.1:3001/profile' })
  await until(
    () => evaluate("!!document.querySelector('#root')").catch(() => false),
    'document',
  )
  await evaluate(
    "Promise.all([import('/src/services/api.ts'), import('/src/store/store.ts'), import('/src/services/auth.service.ts')]).then(([api, store, auth]) => { window.api = api; window.store = store.store; window.auth = auth })",
  )
  return client
}
const state = (p) => p.evaluate('store.getState().auth')
const refresh = (p) =>
  p.evaluate('api.refreshSession().then(x => !!x).catch(() => "network")')
const holdAnswers = () => {
  let release
  holding = new Promise((resolve) => { release = () => { holding = null; resolve() } })
  return release
}
const checksDone = (p) =>
  until(
    () => p.evaluate("navigator.locks.query().then(({ held, pending }) => !held.length && !pending.length)"),
    'session checks finished',
  )
const settled = async (...tabs) => {
  const quietFor = 500
  let last
  let since = Date.now()
  await until(async () => {
    await Promise.all(tabs.map(checksDone))
    const ids = await Promise.all(tabs.map((p) => p.evaluate('api.sessionCoordinator.revisionId()')))
    if (ids[0] !== last || ids.some((id) => id !== ids[0])) {
      last = ids[0]
      since = Date.now()
    }
    return Date.now() - since >= quietFor
  }, 'the session stopped changing')
}
const probe = (p) =>
  p.evaluate('api.default.get("/probe").then(() => true).catch(() => false)')
try {
  await until(async () => {
    try {
      return (await fetch('http://127.0.0.1:3001')).ok
    } catch {
      return false
    }
  }, 'vite')
  port = await browser.ready()
  const [a, b] = await Promise.all([page(), page()])
  await a.send('Page.bringToFront')
  await until(
    async () => (await state(a)).user && (await state(b)).user,
    'two authenticated pages',
  )
  // QA M2: saving a password from an activation link in one tab clears
  // only that tab; the other tabs of the person signed in stay signed in.
  await settled(a, b)
  const fenceBefore = await a.evaluate('api.sessionCoordinator.revisionId()')
  assert.deepEqual(
    await b.evaluate('auth.completeAccountAction("activate", "t".repeat(43), "AnotherPerson123!")'),
    { data: [], items: [], hasMore: false, page: 1, pageSize: 25 },
  )
  await delay(300)
  assert((await state(a)).user, 'activation leaves the other tab signed in')
  assert.equal((await state(b)).user, null, 'the activation tab forgets its own session')
  assert.equal(await a.evaluate('api.sessionCoordinator.revisionId()'), fenceBefore, 'activation publishes no session change')
  await b.evaluate('store.getState().auth.user || api.refreshSession()')
  await until(async () => (await state(b)).user, 'activation tab can restore the shared session')
  console.log('PASS: activating an account in one tab keeps the other tabs signed in')
  const offerSession = (offer) => a.evaluate(
    `{ const c = new BroadcastChannel('service-desk:auth:v1'); c.postMessage(${offer}); c.close() }`,
  )
  const currentId = 'JSON.parse(localStorage.getItem("service-desk:auth:v1")).id'
  const staysSignedOut = async (label) => {
    await delay(250)
    assert.equal((await state(b)).user, null, `${label}: the tab stays signed out`)
    assert.equal(await b.evaluate('api.getAccessToken()'), null, `${label}: the tab holds no token`)
  }
  for (const action of ['activate', 'reset-password']) {
    const giveUp = `auth.completeAccountAction("${action}", "t".repeat(43), "AnotherPerson123!")`
    await b.evaluate(giveUp)
    await staysSignedOut(action)
    await offerSession(`{ type: 'request', id: ${currentId} }`)
    await staysSignedOut(`${action}, another tab shares its session`)
    await offerSession(`{ type: 'session', id: ${currentId}, session: store.getState().auth }`)
    await staysSignedOut(`${action}, a late session message`)
    assert.equal(await refresh(a), true)
    await staysSignedOut(`${action}, another tab checks the session`)
    await b.evaluate('window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("pageshow"))')
    await staysSignedOut(`${action}, coming back to the tab`)
    assert.equal(await probe(b), false)
    await staysSignedOut(`${action}, a request without a session`)
    assert.equal(await refresh(b), true, 'its own check restores the shared session')
    await until(async () => (await state(b)).user, 'restored by its own check')

    let release = holdAnswers()
    await b.evaluate('window.ownCheck = api.refreshSession().then((x) => !!x); true')
    await until(() => active === 1, 'own check in flight')
    await b.evaluate(giveUp)
    assert.equal(active, 1, 'the check is still in flight')
    release()
    assert.equal(await b.evaluate('window.ownCheck'), false)
    await staysSignedOut(`${action}, during its own check`)
    assert.equal(await probe(a), true, 'the other tab continues with the replaced token')
    assert((await state(a)).user)

    release = holdAnswers()
    await a.evaluate('void api.refreshSession(); true')
    await until(() => active === 1, 'other check in flight')
    await b.evaluate('window.ownCheck = api.refreshSession().then((x) => !!x); true')
    await b.evaluate(giveUp)
    assert.equal(active, 1, 'the other check is still in flight')
    release()
    assert.equal(await b.evaluate('window.ownCheck'), false)
    await staysSignedOut(`${action}, while waiting for another tab`)
    assert.equal(await refresh(b), true)
    await until(async () => (await state(b)).user, 'restored again')
  }
  console.log('PASS: a tab that gave up its session after an activation or reset never gets it back from another tab')
  const putDraft = async page => page.evaluate(`import('/src/store/requestDraftSlice.ts').then(({saveRequestDraft}) => store.dispatch(saveRequestDraft({ownerId: 10, values: {title:'Sensitive draft',description:'Private',categoryId:4,priority:'HIGH',tagIds:[7],allRegions:true,allDepartments:true,affectedRegionIds:[],affectedDepartmentIds:[]}})))`)
  const draft = page => page.evaluate('store.getState().requestDraft.values')
  const storedDraft = page => page.evaluate("sessionStorage.getItem('requestDraft')")
  await putDraft(a); await putDraft(b)
  await assertPrivateStorage(a.evaluate)
  await assertPrivateStorage(b.evaluate)
  await refresh(a)
  assert.equal((await draft(a)).title, 'Sensitive draft', 'same-user refresh preserves draft')
  await a.evaluate(`import('/src/store/authSlice.ts').then(({signedIn}) => { const auth=store.getState().auth; store.dispatch(signedIn({accessToken:auth.accessToken,user:{...auth.user,id:999}})); })`)
  assert.equal(await draft(a), null, 'another account cannot inherit draft')
  assert(!String(await storedDraft(a)).includes('Sensitive draft'), 'stored draft dropped for another account')
  await refresh(a); await putDraft(a)
  await a.evaluate("document.querySelector('a[href=\"/profile/security\"]').click()")
  await until(() => a.evaluate("document.body?.innerText.includes('Where you’re signed in') && document.querySelectorAll('.session-list li').length === 3"), 'session management loaded').catch(async error => { console.error('Session diagnostics', await a.evaluate("document.body?.innerText ?? ''"), errors); throw error })
  if (process.argv.includes('--visual-stabilization')) await captureMatrix({ send: a.send, evaluate: a.evaluate }, 'profile-other-sessions')
  for (const scheme of ['light', 'dark']) {
    await a.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
    await until(() => a.evaluate(`document.documentElement.dataset.theme === '${scheme}'`), 'session theme')
    for (const width of [1440, 320]) {
      await a.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width === 320 })
      assert(await a.evaluate(`(() => {
        const button = document.querySelector('.session-current-logout');
        const rows = [...document.querySelectorAll('.session-list li')];
        return rows[0].contains(button) && rows[0].textContent.includes('This device') &&
          rows.slice(1).every(row => !row.textContent.includes('This device')) &&
          button.textContent.trim() === 'Sign out' &&
          (innerWidth > 640 || button.getBoundingClientRect().height >= 44) &&
          document.documentElement.scrollWidth <= innerWidth;
      })()`))
    }
  }
  await a.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  await a.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  await a.evaluate("document.querySelector('.session-current-logout').focus()")
  assert(await a.evaluate("document.activeElement.matches('.session-current-logout:focus-visible') && (getComputedStyle(document.activeElement).outlineStyle === 'solid' || getComputedStyle(document.activeElement).boxShadow !== 'none')"))
  // The app's own confirmation dialog: Cancel keeps the session.
  const answer = async (button) => {
    await until(() => a.evaluate("!!document.querySelector('dialog[open] button[data-confirm]')"), 'confirmation shown')
    await a.evaluate(`(() => { const dialog = document.querySelector('dialog[open]'); const el = ${JSON.stringify(button)} === 'confirm' ? dialog.querySelector('button[data-confirm]') : [...dialog.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel'); el.click() })()`)
    await until(() => a.evaluate("!document.querySelector('dialog[open]')"), 'confirmation closed')
  }
  await a.evaluate("document.querySelector('.session-current-logout').click()")
  await answer('cancel')
  assert.equal(logouts, 0, 'existing current-device confirmation can still cancel')
  await a.send('Emulation.setEmulatedMedia', { features: [] })
  await a.evaluate("document.querySelector('.session-list button:not(.session-current-logout)').click()")
  await answer('cancel')
  assert.equal(sessionRows.length, 3)
  await a.evaluate("document.querySelector('.session-list button:not(.session-current-logout)').click()")
  await answer('confirm')
  await until(() => sessionRows.length === 2, 'remote session revoked')
  await until(() => a.evaluate("document.querySelectorAll('.session-list li').length === 2"), 'session list refreshed')
  await a.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  assert(await a.evaluate('document.documentElement.scrollWidth <= innerWidth'))
  await a.evaluate("[...document.querySelectorAll('button')].find(b => b.textContent === 'Sign out everywhere else').click()")
  await answer('confirm')
  await until(() => sessionRows.length === 1, 'other sessions revoked')
  assert((await state(a)).user && (await state(b)).user)
  await a.send('Emulation.clearDeviceMetricsOverride')
  console.log('PASS: session UI identifies current device, confirms remote logout, logs out other sessions and fits mobile')
  await a.evaluate("document.querySelector('.session-current-logout').click()")
  await answer('confirm')
  await until(async () => !(await state(a)).user && !(await state(b)).user, 'current-device UI logout clears siblings')
  assert.equal(await draft(a), null); assert.equal(await draft(b), null)
  assert.equal(await storedDraft(a), null, 'logout removes the stored draft')
  await until(() => logouts === 1, 'current-device logout reaches server')
  logouts = 0
  await until(() => a.evaluate("document.body?.innerText.includes('Use your company email and password.')"), 'login page after current-device logout')
  await a.evaluate('auth.login({email:"maya@example.test",password:"fixture"})')
  await until(async () => (await state(a)).user && (await state(b)).user, 'fresh login after device logout')
  await until(() => a.evaluate("location.pathname === '/dashboard'"), 'dashboard after a deliberate sign-out')
  console.log('PASS: current-device session UI signs out both tabs and permits fresh login')

  if (process.argv.includes('--visual-stabilization')) {
    await captureMatrix({ send: a.send, evaluate: a.evaluate }, 'profile-sessions')
    await droppedRequestsSettled()
    assert.deepEqual(errors, [])
    console.log('PASS: profile/session screenshot matrix, desktop/tablet/mobile, light/dark and existing session assertions')
  } else if (process.argv.includes('--session-ui')) {
    await droppedRequestsSettled()
    assert.deepEqual(errors, [])
    console.log('PASS: current-device logout styling/icon, keyboard focus, existing confirmation, remote controls and light/dark/mobile')
  } else if (process.argv.includes('--ui-polish')) {
    await a.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false })
    const shot = await a.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(tmpdir(), 'eds-polish-profile-desktop.png'), Buffer.from(shot.data, 'base64'))
    await a.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    assert(await a.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    const mobileShot = await a.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(tmpdir(), 'eds-polish-profile-mobile.png'), Buffer.from(mobileShot.data, 'base64'))
    assert(await a.evaluate(`document.querySelector('input[autocomplete="current-password"]').closest('label').textContent.includes('Current password')`))
    await droppedRequestsSettled()
    assert.deepEqual(errors, [])
    const passwordValues = async confirm => a.evaluate(`(() => {
      const values = ['CurrentPassword123!', 'NewPassword123!', ${JSON.stringify(confirm)}];
      document.querySelectorAll('.security-form input').forEach((input, index) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, values[index]);
        input.dispatchEvent(new Event('input',{bubbles:true}));
      });
    })()`)
    await passwordValues('Mismatch')
    await a.evaluate('document.querySelector(".security-form").requestSubmit()')
    await until(() => a.evaluate('!!document.querySelector("[data-sonner-toast][data-type=warning]")'), 'password warning toast')
    assert.equal(passwordRequests,0)
    await passwordValues('NewPassword123!')
    passwordFailure = true
    await a.evaluate('document.querySelector(".security-form").requestSubmit()')
    await until(() => a.evaluate('[...document.querySelectorAll("[data-sonner-toast][data-type=error]")].some(el=>el.textContent.includes("Current password is incorrect"))'), 'password error toast')
    assert.equal(await a.evaluate('[...document.querySelectorAll("[data-sonner-toast]")].filter(el=>el.textContent.includes("Current password is incorrect")).length'),1)
    assert(await a.evaluate('document.querySelector(".field-error").textContent.includes("Current password is incorrect")'))
    passwordFailure = false
    await a.evaluate('document.querySelector(".security-form").requestSubmit()')
    await until(() => a.evaluate('[...document.querySelectorAll("[data-sonner-toast][data-type=success]")].some(el=>el.textContent.includes("Password updated"))'), 'password success toast')
    assert.equal(await a.evaluate('[...document.querySelectorAll("[data-sonner-toast]")].filter(el=>el.textContent.includes("Password updated")).length'),1)
    assert.equal(passwordRequests,2)
    await until(async () => !(await state(a)).user && !(await state(b)).user,'password clears both sessions')
    await droppedRequestsSettled()
    assert.deepEqual(errors, [])
    console.log('PASS: Profile/security layout, mobile, inline warning/error, single outcome toasts and password-change sign-out')
  } else {
  assert.equal(peak, 1)
  let before = count
  assert.deepEqual(await Promise.all([refresh(a), refresh(b)]), [true, true])
  assert.equal(count, before + 1)
  assert.equal((await state(a)).accessToken, (await state(b)).accessToken)
  assert.deepEqual(await Promise.all([probe(a), probe(b)]), [true, true])
  console.log(
    'PASS: two real tabs share one simultaneous refresh; both continue API requests',
  )
  token++ // All existing access tokens now rejected by the API fixture.
  before = count
  assert.deepEqual(await Promise.all([probe(a), probe(b)]), [true, true])
  assert.equal(count, before + 1)
  console.log(
    'PASS: simultaneous 401 responses recover once without a refresh storm',
  )
  const { browserContextId } = await browserCommand(
    'Target.createBrowserContext',
  )
  const independent = await page('', browserContextId)
  await until(
    async () => (await state(independent)).user,
    'independent profile session',
  )
  const stale = await a.evaluate(
    '({ id: JSON.parse(localStorage.getItem("service-desk:auth:v1")).id, session: store.getState().auth })',
  )
  await a.evaluate('void api.refreshSession(); true')
  await until(() => active === 1, 'refresh before logout')
  await Promise.all([a.evaluate('auth.logout()'), b.evaluate('auth.logout()')])
  await until(async () => !(await state(b)).user, 'logout propagation')
  assert.equal(logouts, 1)
  assert((await state(independent)).user)
  assert.equal(await probe(independent), true)
  console.log(
    'PASS: logout leaves unrelated browser context/session authenticated',
  )
  before = count
  assert.equal(await probe(b), false)
  assert.equal(count, before)
  await a.evaluate(
    `{ const c = new BroadcastChannel('service-desk:auth:v1'); c.postMessage({type:'session', ...${JSON.stringify(stale)}}); c.close() }`,
  )
  await delay(150)
  assert.equal((await state(b)).user, null)
  await until(async () => /Use your company email and password\./.test(await b.evaluate("document.body?.innerText ?? ''")), 'login route rendered after logout')
  console.log(
    'PASS: concurrent logout waits for refresh, revokes once, clears sibling UI/credentials and rejects stale broadcasts',
  )
  await a.evaluate('auth.login({email:"maya@example.test",password:"fixture"})')
  await until(async () => (await state(b)).user, 'login propagation')
  assert.equal(await probe(b), true)
  await putDraft(a); await putDraft(b)
  await assertPrivateStorage(a.evaluate)
  await assertPrivateStorage(b.evaluate)
  rejection = true
  await refresh(a)
  await until(async () => !(await state(b)).user, 'deactivation propagation')
  assert.equal(await draft(a), null); assert.equal(await draft(b), null)
  console.log(
    'PASS: login propagates; backend session rejection/deactivation clears both tabs and drafts',
  )
  await a.evaluate('auth.login({email:"maya@example.test",password:"fixture"})')
  await until(async () => (await state(b)).user, 'login')
  offline = true
  before = count
  assert.deepEqual(await Promise.all([refresh(a), refresh(b)]), [
    'network',
    'network',
  ])
  assert.equal(count, before + 1)
  assert((await state(a)).user && (await state(b)).user)
  offline = false
  await delay(2100)
  assert.equal(await refresh(b), true)
  assert.equal(await probe(a), true)
    console.log(
      'PASS: network failure retains auth, bounds attempts and recovers on later retry',
    )
    throttled = true
    before = count
    assert.deepEqual(await Promise.all([refresh(a), refresh(b)]), ['network', 'network'])
    assert.equal(count, before + 1)
    assert((await state(a)).user && (await state(b)).user)
    await delay(2200)
    assert.equal(count, before + 1, '429 must not automatically retry')
    throttled = false
    assert.equal(await refresh(b), true)
    console.log('PASS: refresh throttling retains both sessions and retries only on explicit action')

    await a.evaluate('auth.logout()')
    await until(async () => !(await state(b)).user, 'logout before throttled login')
    await until(async () => (await a.evaluate("document.body?.innerText ?? ''")).includes('Use your company email and password.'), 'login form')
    throttled = true
    const loginsBefore = loginCount
    await a.evaluate(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      for (const [name, value] of [['email', 'maya@example.test'], ['password', 'fixture']]) {
        const input = document.querySelector('input[name="' + name + '"]');
        set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      document.querySelector('button[type="submit"]').click();
    })()`)
    await until(async () => (await a.evaluate("document.body?.innerText ?? ''")).includes('Too many requests'), 'friendly login throttling')
    await delay(2200)
    assert.equal(loginCount, loginsBefore + 1)
    assert.equal((await state(a)).user, null)
    throttled = false
    await a.evaluate('auth.login({email:"maya@example.test",password:"fixture"})')
    await until(async () => (await state(b)).user, 'login recovery')
    console.log('PASS: login 429 shows a temporary message, keeps sign-in usable and does not loop')
  const neverComesBack = async (label, old) => {
    for (const offer of [
      `{ type: 'session', ...${JSON.stringify(old)} }`,
      `{ type: 'request', id: ${JSON.stringify(old.id)} }`,
      `{ type: 'request', id: ${currentId} }`,
    ]) {
      await offerSession(offer)
      await a.evaluate('window.dispatchEvent(new Event("focus"))')
      await b.evaluate('window.dispatchEvent(new Event("focus"))')
      await staysSignedOut(label)
      assert.equal((await state(a)).user, null, label)
    }
  }
  const signedInNow = () => a.evaluate(`({ id: ${currentId}, session: store.getState().auth })`)
  let earlier = await signedInNow()
  let release = holdAnswers()
  await b.evaluate('void api.refreshSession(); true')
  await until(() => active === 1, 'check during password change')
  await a.evaluate('window.change = auth.changePassword("fixture", "ReplacementPassword123!"); true')
  release()
  await a.evaluate('window.change')
  await until(async () => !(await state(a)).user && !(await state(b)).user, 'password-change sibling invalidation')
  await neverComesBack('after a password change', earlier)
  await a.evaluate('auth.login({email:"maya@example.test",password:"fixture"})')
  await until(async () => (await state(b)).user, 'login before sign-out')
  earlier = await signedInNow()
  release = holdAnswers()
  await b.evaluate('void api.refreshSession(); true')
  await until(() => active === 1, 'check during sign-out')
  await a.evaluate('window.leaving = auth.logout(); true')
  release()
  await a.evaluate('window.leaving')
  await until(async () => !(await state(a)).user && !(await state(b)).user, 'sign-out during a check')
  await neverComesBack('after a sign-out', earlier)
  console.log('PASS: no tab gets the old session back after a password change or sign-out')
  await a.evaluate('auth.login({email:"maya@example.test",password:"fixture"})')
  await until(async () => (await state(b)).user, 'login after password change')
  console.log('PASS: password change clears both tabs and requires fresh authentication')
  const c = await page('window.BroadcastChannel = undefined')
  await until(async () => (await state(c)).user, 'channel fallback')
  await Promise.all([refresh(a), refresh(c)])
  assert.equal(peak, 1)
  await a.evaluate('auth.logout()')
  await until(async () => !(await state(c)).user, 'storage logout fallback')
  console.log(
    'PASS: no BroadcastChannel uses serialized refresh and storage logout events',
  )
  const blockedStorage = await page(
    'Storage.prototype.setItem = () => { throw new DOMException("blocked", "SecurityError") }',
  )
  before = count
  assert.equal(await refresh(blockedStorage), 'network')
  assert.equal(count, before)
  await until(
    async () =>
      /Enable site storage/.test(
        await blockedStorage.evaluate("document.body?.innerText ?? ''"),
      ),
    'blocked storage UI',
  )
  console.log(
    'PASS: blocked metadata storage does not risk an uncoordinated refresh',
  )
  const d = await page(
    'Object.defineProperty(navigator, "locks", {value: undefined})',
  )
  before = count
  assert.equal(await refresh(d), 'network')
  assert.equal(count, before)
  await until(
    async () =>
      /Unable to connect/.test(await d.evaluate("document.body?.innerText ?? ''")),
    'fallback error UI',
  )
  console.log(
    'PASS: no Web Locks fails safely with connection retry UI and no cookie race',
  )
  await a.evaluate('auth.login({email:"maya@example.test",password:"fixture"})')
  await until(async () => (await state(b)).user, 'login before owner closure')
  blockRefresh = true
  await a.evaluate('void api.refreshSession().catch(() => {}); true')
  await until(() => heldRequest, 'refresh in flight')
  closing = true
  await b.send('Target.closeTarget', { targetId: a.target.id })
  blockRefresh = false
  before = count
  assert.equal(await refresh(b), true)
  assert.equal(count, before + 1, 'the next tab checks the session once')
  assert.equal(await probe(b), true)

  const owner = await page()
  await until(async () => (await state(owner)).user, 'new refresh owner')
  heldRequest = null
  blockRefresh = true
  await owner.evaluate('void api.refreshSession().catch(() => {}); true')
  await until(() => heldRequest, 'second refresh in flight')
  await b.send('Target.closeTarget', { targetId: owner.target.id })
  blockRefresh = false
  rejection = true
  before = count
  assert.equal(await refresh(b), false)
  assert.equal(count, before + 1, 'a refused check is not repeated')
  await until(async () => !(await state(b)).user, 'signed out when the server refuses')
  await b.evaluate('auth.login({email:"maya@example.test",password:"fixture"})')
  assert.equal(await probe(b), true)
  console.log(
    'PASS: closing refresh owner releases lock; the next tab checks once, and the server decides if the session continues',
  )
  await assertPrivateStorage(b.evaluate)
  const stored = await b.evaluate(
    'JSON.stringify({...localStorage}) + JSON.stringify({...sessionStorage}) + document.cookie',
  )
  assert(!stored.includes('access-') && !stored.includes('opaque-'))
  await droppedRequestsSettled()
  assert.deepEqual(errors, [])
  console.log(
    'PASS: tokens absent from persistent JS storage; no browser runtime errors',
  )
  a11y.finish()
}
} catch (failure) {
  await saveFailure({ flow: 'session', failure, port: browser.port, log: serverLog })
  throw failure
} finally {
  await cleanUp({
    profile: browser.profile,
    prefix: 'eds-multitab-',
    processes: [...browser.processes, vite],
    steps: [() => a11y.finish({ check: false }), () => clients.forEach((client) => client.ws.close())],
  })
}
