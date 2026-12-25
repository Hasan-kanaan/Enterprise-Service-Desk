// Two-step sign-in in a real browser against a mocked API: the code step at
// sign-in (wrong code, recovery code switch, right code) and the forced
// setup page (QR code, confirm, recovery codes, then the workspace).
import assert from 'node:assert/strict'
import { createA11y } from './a11y.mjs'
import { cleanUp } from './cleanup.mjs'
import { startBrowser } from './browser.mjs'
import { recordOutput, saveFailure } from './failure-report.mjs'
import { pageCommands } from './page-commands.mjs'
import { createDroppedRequests, droppedRequestsSettled } from './dropped-requests.mjs'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '..')
const a11y = createA11y('mfa', () => 'ADMIN')
/** The page a step last looked at: scanned once the step's wait succeeds. */
let lastEvaluate
const vite = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '3004', '--strictPort'], {
  cwd: root,
  env: { ...process.env, VITE_API_URL: 'http://127.0.0.1:8000' },
  windowsHide: true,
  stdio: 'pipe',
})
const serverLog = recordOutput(vite)
const browser = startBrowser({ prefix: 'eds-mfa-' })

const errors = []
const calls = []
const admin = { id: 1, displayName: 'Ada Admin', email: 'ada@example.test', role: 'ADMIN' }
const newcomer = { id: 2, displayName: 'Noor New', email: 'noor@example.test', role: 'ADMIN' }
let signedIn = null
let confirmed = false
let emailCodesResent = 0
const codes = Array.from({ length: 10 }, (_, i) => `ABCDE-FGH${String(i).padStart(2, '0')}`.slice(0, 11))

function answer(method, path, body) {
  calls.push(`${method} ${path}`)
  if (path === '/auth/setup/status') return [200, { available: false }]
  if (path === '/auth/refresh') return signedIn ? [200, { accessToken: 'access', user: signedIn }] : [401, { message: 'No session' }]
  if (path === '/auth/login') {
    if (body.email === admin.email) return [201, { mfaRequired: true, challenge: 'opaque-challenge', expiresInSeconds: 300 }]
    signedIn = { ...newcomer, mfaSetupRequired: true }
    return [201, { accessToken: 'access', user: signedIn }]
  }
  if (path === '/auth/login/mfa') {
    assert.equal(body.challenge, 'opaque-challenge')
    if (body.code === '123456' || body.code === 'ABCDE-FGHJK') {
      signedIn = admin
      return [201, { accessToken: 'access', user: admin, ...(body.code.includes('-') ? { recoveryCodesLeft: 9 } : {}) }]
    }
    return [401, { message: 'The code is not valid' }]
  }
  if (path === '/auth/mfa/setup') return [200, { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', uri: 'otpauth://totp/Kino%20Service%20Desk:noor%40example.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Kino%20Service%20Desk', expiresAt: new Date(Date.now() + 9e5).toISOString(), emailCode: 'sent' }]
  if (path === '/auth/mfa/setup/email-code') {
    emailCodesResent++
    return [200, { emailCode: 'sent' }]
  }
  if (path === '/auth/mfa/setup/confirm') {
    if (!body.setupCode) return [400, { message: 'Enter the code we emailed you.' }]
    if (body.setupCode !== '246810') return [400, { message: 'The email code is not valid.' }]
    if (body.code !== '654321') return [400, { message: 'The code is not valid' }]
    confirmed = true
    signedIn = { ...newcomer, mfaSetupRequired: false }
    return [200, { enabled: true, recoveryCodes: codes }]
  }
  if (path === '/auth/logout') {
    if (signOutFails) return [503, { message: 'Unavailable' }]
    signedIn = null
    return [201, {}]
  }
  // The workspace may only load once setup is done.
  if (signedIn?.mfaSetupRequired && !['/users/profile', '/auth/mfa'].includes(path))
    errors.push(`workspace request before setup: ${method} ${path}`)
  if (path === '/notifications/unread-count') return [200, { unreadCount: 0 }]
  if (path === '/approvals/summary') return [200, { pending: 0, asked: false }]
  if (path === '/admin/overview')
    return [200, { checkedAt: new Date().toISOString(), approvals: { waiting: 0, oldestRequestedAt: null, stuck: 0, waitingForRequester: 0 }, lineManagers: { inactive: 0, none: 0 }, accounts: { notActivated: 0, failedInvitations: 0 }, mfa: { notSetUp: 0, locked: 0 }, teamsWithoutManager: 0, unroutableCategories: null, announcement: null, recentChanges: [], system: null }]
  return [200, { data: [], items: [], hasMore: false, page: 1, pageSize: 25 }]
}

let port
let signOutFails = false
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
        [status, body] = answer(request.method, new URL(request.url).pathname, request.postData ? JSON.parse(request.postData) : {})
    } catch (error) {
      errors.push(String(error))
      status = 500
    }
    await send('Fetch.fulfillRequest', {
      requestId,
      responseCode: status,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'Access-Control-Allow-Origin', value: 'http://127.0.0.1:3004' },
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
  page.evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled);
    if (!button) return false;
    button.click();
    return true;
  })()`)
const text = (page) => page.evaluate('document.body.innerText')
const shows = (page, words) => page.evaluate(`document.body?.innerText.includes(${JSON.stringify(words)}) === true`)
const path = (page) => page.evaluate('location.pathname')

try {
  await until(async () => {
    try {
      return (await fetch('http://127.0.0.1:3004')).ok
    } catch {
      return false
    }
  }, 'vite')
  port = await browser.ready()
  const page = await open()

  // 1. The code step after a correct password.
  await page.send('Page.navigate', { url: 'http://127.0.0.1:3004/login' })
  await until(() => type(page, 'Company email', admin.email), 'login form')
  await type(page, 'Password', 'correct horse')
  await until(() => click(page, 'Sign in'), 'sign in button')
  await until(async () => (await shows(page, 'Enter the 6-digit code')), 'code step')
  assert.equal(await page.evaluate('!!document.querySelector("[autocomplete=one-time-code]")'), true)
  await type(page, 'Authentication code', '000000')
  await until(() => click(page, 'Verify'), 'verify (wrong)')
  await until(async () => (await shows(page, 'The code is not valid')), 'wrong code message')
  assert.equal(await path(page), '/login')
  await click(page, 'Use a recovery code')
  await until(async () => (await shows(page, 'Enter one of your recovery codes')), 'recovery mode')
  await click(page, 'Use your authenticator app')
  await until(() => type(page, 'Authentication code', '123456'), 'code field again')
  await until(() => click(page, 'Verify'), 'verify (right)')
  // An admin's dashboard is the administration page.
  await until(async () => ['/dashboard', '/admin'].includes(await path(page)), 'signed in to the workspace')
  console.log('PASS: sign-in asks for a code after the password; wrong code stays, right code signs in')

  await page.evaluate("import('/src/services/auth.service.ts').then(auth => auth.logout())")
  await until(async () => (await path(page)) === '/login', 'signed out')

  // 2. Forced setup: nothing else until an authenticator is confirmed.
  await until(() => type(page, 'Company email', newcomer.email), 'login form again')
  await type(page, 'Password', 'correct horse')
  await until(() => click(page, 'Sign in'), 'sign in (newcomer)')
  await until(async () => (await path(page)) === '/two-step-setup', 'redirected to setup')
  await page.send('Page.navigate', { url: 'http://127.0.0.1:3004/admin/accounts' })
  await until(async () => (await path(page)) === '/two-step-setup', 'admin page sends back to setup')
  signOutFails = true
  await until(() => click(page, 'Sign out'), 'sign out from setup')
  await until(async () => (await shows(page, "We couldn't finish signing you out")), 'unfinished sign-out from setup')
  assert.equal((await text(page)).includes('You have been signed out'), false)
  signOutFails = false
  await until(() => click(page, 'Try again'), 'finish the sign-out')
  await until(async () => (await path(page)) === '/login' && (await shows(page, 'You have been signed out')), 'signed out from setup')
  await until(() => type(page, 'Company email', newcomer.email), 'login form after setup sign-out')
  await type(page, 'Password', 'correct horse')
  await until(() => click(page, 'Sign in'), 'sign in again (newcomer)')
  await until(async () => (await path(page)) === '/two-step-setup', 'back to setup')
  console.log('PASS: signing out from two-step setup waits for the server too')
  await until(() => click(page, 'Continue'), 'start setup')
  await until(() => page.evaluate('!!document.querySelector("svg.mfa-qr path")'), 'QR code')
  assert.match(await page.evaluate('document.querySelector("svg.mfa-qr path").getAttribute("d")'), /^M\d+ \d+h1v1h-1z/)
  assert.equal(await page.evaluate('document.querySelector("svg.mfa-qr").innerHTML.includes("otpauth")'), false)
  await until(async () => (await shows(page, 'Sent to your account email. It expires in 10 minutes.')), 'email code note')
  await type(page, 'Code from the app', '111111')
  assert.equal(await page.evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Turn on').disabled`), true, 'no confirm without the email code')
  await type(page, 'Code from your email', '135790')
  await until(() => click(page, 'Turn on'), 'confirm (wrong email code)')
  await until(async () => (await shows(page, 'The email code is not valid.')), 'wrong email code')
  await until(() => click(page, 'Send a new code'), 'resend email code')
  await until(() => emailCodesResent === 1, 'email code resent')
  await type(page, 'Code from your email', '246810')
  await until(() => click(page, 'Turn on'), 'confirm (wrong)')
  await until(async () => (await shows(page, 'The code is not valid')), 'wrong setup code')
  await type(page, 'Code from the app', '654321')
  await until(() => click(page, 'Turn on'), 'confirm (right)')
  await until(async () => (await page.evaluate('document.querySelectorAll(".mfa-recovery-codes li").length')) === 10, 'recovery codes')
  assert(confirmed)
  await click(page, 'I saved these codes, continue')
  await until(async () => ['/dashboard', '/admin'].includes(await path(page)), 'workspace after setup')
  console.log('PASS: forced setup blocks the workspace, shows a drawn QR code, needs the emailed code, shows ten recovery codes, then continues')

  await droppedRequestsSettled()
  assert.deepEqual(errors, [])
  console.log('PASS: no browser errors and no workspace requests before setup')
  a11y.finish()
} catch (failure) {
  await saveFailure({ flow: 'mfa', failure, port: browser.port, log: serverLog })
  throw failure
} finally {
  await cleanUp({
    profile: browser.profile,
    prefix: 'eds-mfa-',
    processes: [...browser.processes, vite],
    steps: [() => a11y.finish({ check: false })],
  })
}
