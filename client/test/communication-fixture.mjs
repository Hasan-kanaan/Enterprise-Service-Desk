import { pageFixture } from './list-fixture.mjs'
export function submission(request) {
  if (!request.postData) return { body: {}, files: [] }
  if (!request.postData.startsWith('--')) return { body: JSON.parse(request.postData), files: [] }
  const payload = request.postData.match(/name="payload"\r\n\r\n([^\r]+)/)
  const files = [...request.postData.matchAll(/filename="([^"]+)"/g)].map((match, i) => ({ id: Date.now() + i, filename: match[1], byteSize: 12, contentType: 'text/plain', createdAt: new Date().toISOString(), deletedAt: null }))
  return { body: JSON.parse(payload[1]), files }
}
export function communicationFixture() {
  const records = []
  const cycles = new Map()
  let failure = null
  let failureMessage = null
  const failedKeys = []
  return {
    records,
    failedKeys,
    mergedInto: () => [],
    fail(status, message = null) {
      failure = status
      failureMessage = message
    },
    /** reader: staff who only read the ticket (notes yes, posting no). */
    respond(request, ticket, cycle, user, canRead, support, reader = false) {
      const match = new URL(request.url).pathname.match(
        /^\/tickets\/(\d+)\/(messages|internal-notes)(?:\/(\d+))?(?:\/attachments\/(\d+))?$/,
      )
      if (!match) return null
      if (!canRead) return [404, { message: 'Not found' }]
      cycles.set(cycle.id, { ...cycle, ticketId: ticket.id })
      const kind = match[2]
      if (kind === 'internal-notes' && !support && !reader)
        return [403, { message: 'Forbidden' }]
      const canPost =
        !['RESOLVED', 'CLOSED', 'CANCELLED'].includes(ticket.status) &&
        (support || user.role === 'EMPLOYEE')
      const merged = kind === 'messages' && (support || reader) ? this.mergedInto(ticket) : []
      const originOf = (record) => merged.find((item) => item.id === record.ticketId)
      const inStream = (record) => (record.ticketId === ticket.id || originOf(record)) && record.kind === kind
      const project = (record) => ({
        ...record,
        ...(originOf(record) ? { origin: { ticketId: record.ticketId, requester: originOf(record).requester }, createdInCycleId: cycle.id } : {}),
        content: record.deletedAt ? null : record.content,
        attachments: (record.attachments ?? []).map(file => record.deletedAt || file.deletedAt ? { ...file, filename: null, deletedAt: file.deletedAt ?? record.deletedAt } : file),
        canDelete: canPost && !record.deletedAt && record.author.id === user.id && record.createdInCycleId === cycle.id,
        canEdit:
          !record.deletedAt && canPost &&
          record.author.id === user.id &&
          record.createdInCycleId === cycle.id,
      })
      if (request.method === 'GET') {
        const page = pageFixture(records.filter(inStream), new URL(request.url))
        return [
          200,
          {
            currentCycleId: cycle.id,
            cycles: [...cycles.values()].filter(c => c.ticketId === ticket.id).sort((a, b) => b.sequenceNumber - a.sequenceNumber).map(c => ({ ...c, isEnded: c.id !== cycle.id || ['RESOLVED', 'CLOSED', 'CANCELLED'].includes(ticket.status) })),
            canPost,
            canReadNotes: support,
            total: records.filter(record => inStream(record) && !record.deletedAt).length,
            hasMore: page.hasMore,
            nextCursor: page.nextCursor,
            records: page.items.reverse().map(project),
          },
        ]
      }
      if (failure) {
        const status = failure
        const message = failureMessage
        failure = null
        failureMessage = null
        if (request.method === 'POST')
          failedKeys.push(submission(request).body.clientRequestId)
        return [
          status,
          {
            message:
              message ??
              (status === 409
                ? 'Reload before retrying'
                : 'Temporary server failure'),
          },
        ]
      }
      const { body, files } = submission(request)
      if (!canPost || body.expectedCycleId !== cycle.id)
        return [409, { message: 'Work cycle changed' }]
      if (request.method === 'DELETE') {
        const record = records.find(record => record.id === Number(match[3]))
        if (!record || record.author.id !== user.id) return [403, {}]
        if (record.createdInCycleId !== cycle.id) return [409, {}]
        if (match[4]) { const file = record.attachments.find(file => file.id === Number(match[4])); file.deletedAt = new Date().toISOString(); return [200, { ...file, filename: null }] }
        else record.deletedAt = new Date().toISOString()
        return [200, project(record)]
      }
      if (request.method === 'PATCH') {
        const record = records.find((record) => record.id === Number(match[3]))
        if (record.author.id !== user.id) return [403, {}]
        if (record.createdInCycleId !== cycle.id) return [409, {}]
        record.content = body.content
        record.editedAt = new Date().toISOString()
        return [200, project(record)]
      }
      const duplicate = records.find(
        (record) => record.clientRequestId === body.clientRequestId,
      )
      if (duplicate) return [201, project(duplicate)]
      const { sendTo, ...content } = body
      if (sendTo) {
        if (!support || kind !== 'messages') return [403, { message: 'Only support can choose who gets a reply.' }]
        if (files.length) return [400, { message: "Files can only go to this ticket's own requester." }]
        if (Array.isArray(sendTo) && !sendTo.every((id) => merged.some((item) => item.id === id))) return [400, { message: 'Choose only tickets that are merged into this one.' }]
      }
      const record = {
        ...content,
        id: records.length + 1,
        ticketId: Array.isArray(sendTo) ? sendTo[0] : ticket.id,
        ...(sendTo === 'ALL' ? { sentTo: [{ ticketId: ticket.id, requester: { id: ticket.requesterId, displayName: ticket.requester?.displayName ?? 'Maya' } }, ...merged.map((item) => ({ ticketId: item.id, requester: item.requester }))] } : {}),
        kind,
        createdInCycleId: cycle.id,
        author: { id: user.id, displayName: user.displayName },
        createdAt: new Date().toISOString(),
        editedAt: null,
        deletedAt: null,
        attachments: files,
      }
      records.push(record)
      if (
        kind === 'messages' &&
        user.role === 'EMPLOYEE' &&
        ticket.status === 'WAITING_FOR_EMPLOYEE'
      )
        ticket.status = 'IN_PROGRESS'
      return [201, project(record)]
    },
  }
}
