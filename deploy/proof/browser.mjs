import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { startBrowser } from '../../client/test/browser.mjs'
import { pageCommands } from '../../client/test/page-commands.mjs'
import { wait } from '../docker.mjs'

export async function openBrowser() {
  let browser
  try {
    browser = startBrowser({
      prefix: 'kino-proof-',
      args: ['--ignore-certificate-errors', '--host-resolver-rules=MAP *.localhost 127.0.0.1', '--window-size=1440,1000'],
    })
  } catch {
    return null
  }
  const port = await browser.ready()

  const open = async (address, headers) => {
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json()
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((done, fail) => {
      ws.addEventListener('open', done, { once: true })
      ws.addEventListener('error', fail, { once: true })
    })
    const send = pageCommands(ws)
    const sockets = new Set()
    const problems = []
    const addresses = new Map()
    ws.addEventListener('message', (event) => {
      const { method, params } = JSON.parse(event.data)
      if (method === 'Network.webSocketHandshakeResponseReceived' && params.response.status === 101) sockets.add(params.requestId)
      if (method === 'Network.webSocketClosed') sockets.delete(params.requestId)
      if (method === 'Network.requestWillBeSent') addresses.set(params.requestId, params.request.url)
      if (method === 'Network.loadingFailed') problems.push(`${addresses.get(params.requestId)}: ${params.errorText} ${params.blockedReason ?? params.corsErrorStatus?.corsError ?? ''}`)
      if (method === 'Network.responseReceived' && params.response.status >= 400) problems.push(`${params.response.url}: ${params.response.status}`)
      if (method === 'Runtime.exceptionThrown') problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
    })
    await send('Network.enable')
    await send('Page.enable')
    await send('Runtime.enable')
    if (headers) await send('Network.setExtraHTTPHeaders', { headers })
    await send('Page.navigate', { url: address })
    const evaluate = async (expression) =>
      (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
    const until = async (expression, what, limitMs = 30_000) => {
      const end = Date.now() + limitMs
      while (Date.now() < end) {
        if (await evaluate(`Boolean(${expression})`).catch(() => false)) return
        await wait(200)
      }
      await picture('failed')
      throw new Error(`Not proven: ${what}. The page shows: ${String(await evaluate('document.body.innerText')).slice(0, 400)}\n${problems.slice(0, 10).join('\n')}\nAsked for:\n${[...addresses.values()].slice(-25).join('\n')}`)
    }
    const type = async (selector, text) => {
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`)
      await send('Input.insertText', { text })
    }
    const picture = async (name) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(path.join(import.meta.dirname, `${name}.png`), Buffer.from(data, 'base64'))
    }
    return { evaluate, until, type, picture, reload: () => send('Page.reload'), openSockets: () => sockets.size }
  }

  return { open, close: () => browser.processes.forEach((child) => child.kill()) }
}
