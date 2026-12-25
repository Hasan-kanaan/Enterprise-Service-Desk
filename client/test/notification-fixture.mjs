const employeeTypes = ['SUPPORT_MESSAGE', 'WAITING_FOR_EMPLOYEE', 'RESOLVED', 'REOPENED', 'AUTO_CLOSE_WARNING', 'WAITING_REMINDER', 'CLOSED_NO_RESPONSE', 'WAITING_CLOSE_WARNING', 'CLOSED_AUTOMATICALLY', 'REQUEST_WATCHER_ADDED']

export function notificationFixture() {
  const records = []
  const preferences = new Map()
  let nextId = 1
  return {
    records,
    preferences,
    preferenceUpdates: [],
    unsubscribes: [],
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
    approvals: { pending: 0, asked: false },
    respond(request, userId) {
      const url = new URL(request.url)
      const path = url.pathname
      // The navigation asks whether this person has approvals to show.
      if (path === '/approvals/summary')
        return [200, this.approvals]
      if (!path.startsWith('/notifications')) return null
      if (path === '/notifications/unsubscribe' && request.method === 'POST') {
        const body = JSON.parse(request.postData ?? '{}')
        this.unsubscribes.push(body)
        return body.token === 'invalid'
          ? [400, { message: 'This unsubscribe link is invalid or has expired' }]
          : [200, { type: 'SUPPORT_MESSAGE', scope: body.scope ?? 'type' }]
      }
      const own = records.filter((n) => n.recipientUserId === userId)
      if (path === '/notifications/preferences') {
        if (request.method === 'PUT') {
          const { items } = JSON.parse(request.postData ?? '{}')
          this.preferenceUpdates.push(items)
          for (const { type, email } of items) preferences.set(`${userId}:${type}`, email)
        }
        return [
          200,
          {
            items: employeeTypes.map((type) => ({
              type,
              email: preferences.get(`${userId}:${type}`) ?? true,
            })),
          },
        ]
      }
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
        if (url.searchParams.has('page')) {
          const page = Number(url.searchParams.get('page'))
          const pageSize = Number(url.searchParams.get('pageSize'))
          return [200, { items: matching.slice((page - 1) * pageSize, page * pageSize).map(({ recipientUserId: _recipient, ...n }) => n), total: matching.length, page, pageSize }]
        }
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
      const readAllType = url.searchParams.get('type')
      own
        .filter((n) => (path === '/notifications/read-all' && (!readAllType || n.type === readAllType)) || n.id === id)
        .forEach((n) => {
          n.readAt ??= new Date().toISOString()
        })
      return [200, { success: true }]
    },
  }
}
