export function pageCommands(ws, limit = 20_000) {
  let serial = 0
  const pending = new Map()
  const take = (id) => {
    const item = pending.get(id)
    pending.delete(id)
    clearTimeout(item?.timer)
    return item
  }
  ws.addEventListener('message', (event) => {
    const data = JSON.parse(event.data)
    if (!data.id) return
    const item = take(data.id)
    if (data.error) item?.fail(Error(JSON.stringify(data.error)))
    else item?.ok(data.result)
  })
  ws.addEventListener('close', () => {
    for (const [id, { name }] of [...pending]) take(id).fail(Error(`The page closed before it answered: ${name}`))
  })
  return (method, params = {}) =>
    new Promise((ok, fail) => {
      const id = ++serial
      const name = `${method} ${params.expression ?? ''}`.trim().slice(0, 300)
      const timer = setTimeout(() => take(id).fail(Error(`No answer from the page within ${limit / 1000} seconds: ${name}`)), limit)
      pending.set(id, { ok, fail, timer, name })
      ws.send(JSON.stringify({ id, method, params }))
    })
}
