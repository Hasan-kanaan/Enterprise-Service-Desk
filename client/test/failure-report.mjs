import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const results = resolve(import.meta.dirname, '../test-results')
const text = (error) => redact(error instanceof Error ? (error.stack ?? error.message) : String(error))
const annotation = (value) => value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')

const hidden = '[hidden]'
const secretName = /TOKEN|SECRET|PASS|KEY|COOKIE|CREDENTIAL|AUTH|DATABASE_URL/i

export function redact(value, env = process.env) {
  let clean = String(value)
  const secrets = Object.entries(env)
    .filter(([name, secret]) => secretName.test(name) && secret && secret.length >= 6)
    .map(([, secret]) => secret)
    .sort((a, b) => b.length - a.length)
  for (const secret of secrets) clean = clean.replaceAll(secret, hidden)
  return clean
    .replace(/<input\b[^>]*>/gi, (field) => field.replace(/(\svalue=)("[^"]*"|'[^']*')/gi, `$1"${hidden}"`))
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, `$1 ${hidden}`)
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, hidden)
    .replace(/\b(access|opaque)-[\w-]*\d[\w-]*/g, hidden)
    .replace(/\b((?:set-)?cookie|authorization)(["']?\s*[:=]\s*)[^\r\n]*/gi, `$1$2${hidden}`)
    .replace(/([\w-]*(?:token|secret|password|passwd|challenge|api[_-]?key))(["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s&"'<>,;)}]+)/gi, `$1$2${hidden}`)
}

export function recordOutput(child, keep = 200_000) {
  let output = ''
  const add = (data) => {
    output = (output + data.toString()).slice(-keep)
  }
  child.stdout?.on('data', add)
  child.stderr?.on('data', add)
  child.on('exit', (code, signal) => add(`\n[exited: ${code ?? signal}]\n`))
  return () => output
}

const describe = ({ method, params }) => {
  if (method === 'Runtime.consoleAPICalled')
    return `${params.type}: ${params.args.map((arg) => arg.value ?? arg.description ?? arg.type).join(' ')}`
  if (method === 'Runtime.exceptionThrown')
    return `exception: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`
  if (method === 'Log.entryAdded') return `${params.entry.level}: ${params.entry.text} ${params.entry.url ?? ''}`
  return null
}

async function capture(target, folder, index) {
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  const waiting = new Map()
  const lines = []
  let serial = 0
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data)
    if (message.id) waiting.get(message.id)?.(message.result ?? {})
    else {
      const line = describe(message)
      if (line) lines.push(line)
    }
  })
  await new Promise((open, fail) => {
    socket.addEventListener('open', open, { once: true })
    socket.addEventListener('error', () => fail(Error('The page could not be reached')), { once: true })
  })
  const send = (method, params = {}) =>
    Promise.race([
      new Promise((answer) => {
        waiting.set(++serial, answer)
        socket.send(JSON.stringify({ id: serial, method, params }))
      }),
      delay(4000, {}, { ref: false }),
    ])
  try {
    await send('Runtime.enable')
    await send('Log.enable')
    const page = await send('Runtime.evaluate', {
      returnByValue: true,
      expression: `({
        address: location.href,
        state: document.readyState,
        requests: performance.getEntriesByType('resource').map((entry) => [entry.responseStatus, Math.round(entry.startTime), Math.round(entry.duration), entry.name].join(' ')),
        html: document.documentElement.outerHTML,
      })`,
    })
    const { address = target.url, state = 'unknown', requests = [], html = '' } = page.result?.value ?? {}
    writeFileSync(
      join(folder, `page-${index}-console.txt`),
      [`Address: ${address}`, `Document: ${state}`, '', 'Console:', ...lines, '', 'Requests (status, start ms, duration ms, address):', ...requests, ''].map((line) => redact(line)).join('\n'),
    )
    writeFileSync(join(folder, `page-${index}.html`), redact(html))
    const image = await send('Page.captureScreenshot', { format: 'png' })
    if (image.data) writeFileSync(join(folder, `page-${index}.png`), Buffer.from(image.data, 'base64'))
  } finally {
    socket.close()
  }
}

export async function saveFailure({ flow, failure, port, log, folder = join(results, flow) }) {
  if (process.env.GITHUB_ACTIONS)
    console.log(`::error title=${annotation(`${flow} flow`)}::${annotation(text(failure).slice(0, 1500))}`)
  try {
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'error.txt'), `${text(failure)}\n`)
    writeFileSync(join(folder, 'server.log'), redact(log()))
    if (!port) throw Error('the browser never started, so there is no page to save')
    const answer = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(4000) })
    const pages = (await answer.json()).filter(({ type }) => type === 'page')
    const saved = await Promise.allSettled(pages.map((page, index) => capture(page, folder, index + 1)))
    for (const { reason } of saved) if (reason) console.warn(`WARNING: failure report: ${reason.message}`)
    console.log(`Saved the failure report in ${folder}`)
  } catch (error) {
    console.warn(`WARNING: failure report: ${error instanceof Error ? error.message : error}`)
  }
}
