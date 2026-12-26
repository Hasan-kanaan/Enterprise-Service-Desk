import { createHmac } from 'node:crypto'
import { Agent, request } from 'node:https'
import { createRequire } from 'node:module'

const { io } = createRequire(new URL('../../client/package.json', import.meta.url))('socket.io-client')

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')

function lookup(_name, options, done) {
  if (options.all) done(null, [{ address: '127.0.0.1', family: 4 }])
  else done(null, '127.0.0.1', 4)
}

export function visitors({ port, ca, jwtSecret }) {
  const agent = new Agent({ keepAlive: true, maxSockets: 200, ca, lookup })
  const origin = `https://desk.localhost:${port}`

  const send = (method, path, { token, body, host = 'api.desk.localhost', timeoutMs = 30_000, fresh = false } = {}) =>
    new Promise((done) => {
      const started = performance.now()
      const finish = (status, text = '', stale = false) => done({ status, text, stale, ms: performance.now() - started })
      const payload = body && JSON.stringify(body)
      const call = request(
        {
          agent: fresh ? new Agent({ ca, lookup }) : agent,
          host,
          port,
          method,
          path,
          timeout: timeoutMs,
          headers: {
            Origin: origin,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          },
        },
        (response) => {
          let text = ''
          response.setEncoding('utf8')
          response.on('data', (part) => (text += part))
          response.on('end', () => finish(response.statusCode, text))
          response.on('error', (error) => finish(error.code ?? 'cut off'))
        },
      )
      call.on('timeout', () => call.destroy(Object.assign(new Error('timeout'), { code: 'timeout' })))
      call.on('error', (error) => finish(error.code ?? 'no answer', '', call.reusedSocket && error.code === 'ECONNRESET'))
      call.end(payload)
    })

  const ask = async (method, path, options) => {
    const answer = await send(method, path, options)
    return method === 'GET' && answer.stale ? send(method, path, { ...options, fresh: true }) : answer
  }

  const tokenFor = ({ id, session, version }) => {
    const now = Math.floor(Date.now() / 1000)
    const text = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: id, sid: session, sessionVersion: version, iat: now, exp: now + 7200 })}`
    return `${text}.${createHmac('sha256', jwtSecret).update(text).digest('base64url')}`
  }

  const live = (token) =>
    io(`https://api.desk.localhost:${port}/tickets`, {
      agent: new Agent({ ca, lookup }),
      transports: ['websocket'],
      forceNew: true,
      auth: { token },
      extraHeaders: { Origin: origin },
      reconnectionDelay: 200,
      reconnectionDelayMax: 1000,
    })

  return { ask, tokenFor, live, close: () => agent.destroy() }
}
