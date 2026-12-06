export function notificationFixture() {
  const records = []
  let nextId = 1
  return {
    records,
    add(recipientUserId, type, ticketId, subtaskId = null, actor = null) {
      const record = {
        id: nextId++,
        recipientUserId,
        type,
        ticketId,
        subtaskId,
        createdAt: new Date().toISOString(),
        readAt: null,
        actor,
      }
      records.push(record)
      return record
    },
    respond(request, userId) {
      const url = new URL(request.url)
      const path = url.pathname
      if (!path.startsWith('/notifications')) return null
      const own = records.filter((n) => n.recipientUserId === userId)
      if (request.method === 'GET') {
        if (path === '/notifications/unread-count')
          return [200, { count: own.filter((n) => !n.readAt).length }]
        const status = url.searchParams.get('status')
        const type = url.searchParams.get('type')
        const limit = Number(url.searchParams.get('limit') ?? 25)
        const start = Number(url.searchParams.get('cursor') ?? 0)
        const matching = own
          .slice()
          .reverse()
          .filter(
            (n) =>
              (!status || (status === 'unread') === !n.readAt) &&
              (!type || n.type === type),
          )
        const items = matching
          .slice(start, start + limit)
          .map(({ recipientUserId: _recipient, ...n }) => n)
        const hasMore = matching.length > start + limit
        return [
          200,
          { items, hasMore, nextCursor: hasMore ? String(start + limit) : null },
        ]
      }
      const id = Number(path.split('/')[2])
      if (path !== '/notifications/read-all' && !own.some((n) => n.id === id))
        return [404, { message: 'Notification not found' }]
      own
        .filter((n) => path === '/notifications/read-all' || n.id === id)
        .forEach((n) => {
          n.readAt ??= new Date().toISOString()
        })
      return [200, { success: true }]
    },
  }
}
