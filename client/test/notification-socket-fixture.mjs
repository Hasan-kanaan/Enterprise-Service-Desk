// Minimal Engine.IO v4 long-polling server for the /notifications namespace,
// served through CDP request interception so browser flows can push live
// notification signals without a real socket server.
const SEPARATOR = '\x1e'
const NAMESPACE = '/notifications'

export function notificationSocketFixture() {
  const sessions = new Map()
  let nextSid = 1
  const flush = (session) => {
    if (!session.waiter || !session.queue.length) return
    const resolve = session.waiter
    session.waiter = null
    resolve(session.queue.splice(0).join(SEPARATOR))
  }
  const text = (status, body) => [status, Buffer.from(body)]
  return {
    tokens: [],
    get connected() {
      return [...sessions.values()].some((session) => session.joined)
    },
    push(kind = 'created') {
      for (const session of sessions.values()) {
        if (!session.joined) continue
        session.queue.push(
          `42${NAMESPACE},${JSON.stringify(['notifications:changed', { kind }])}`,
        )
        flush(session)
      }
    },
    async respond(request) {
      const url = new URL(request.url)
      if (!url.pathname.startsWith('/socket.io/')) return null
      const sid = url.searchParams.get('sid')
      if (!sid) {
        const id = `sid-${nextSid++}`
        sessions.set(id, { queue: [], waiter: null, joined: false })
        return text(
          200,
          `0${JSON.stringify({ sid: id, upgrades: [], pingInterval: 60000, pingTimeout: 60000, maxPayload: 1000000 })}`,
        )
      }
      const session = sessions.get(sid)
      if (!session) return text(400, '')
      if (request.method === 'POST') {
        for (const packet of (request.postData ?? '').split(SEPARATOR)) {
          if (packet.startsWith(`40${NAMESPACE},`)) {
            const auth = JSON.parse(packet.slice(`40${NAMESPACE},`.length))
            this.tokens.push(auth.token)
            session.joined = true
            session.queue.push(`40${NAMESPACE},${JSON.stringify({ sid: `${sid}-ns` })}`)
          } else if (packet === '1') {
            sessions.delete(sid)
            session.waiter?.('6')
          }
        }
        flush(session)
        return text(200, 'ok')
      }
      const body = await new Promise((resolve) => {
        session.waiter = resolve
        flush(session)
        setTimeout(() => {
          if (session.waiter === resolve) {
            session.waiter = null
            resolve('6')
          }
        }, 5000).unref()
      })
      return text(200, body)
    },
  }
}
