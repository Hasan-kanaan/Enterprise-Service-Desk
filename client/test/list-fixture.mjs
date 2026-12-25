export function pageFixture(rows, url, dated = true) {
  const p = url.searchParams
  if (p.has('page')) return numberedFixture(rows, url, dated)
  const search = (p.get('search') ?? '').trim().toLowerCase()
  let matches = rows.filter(row => {
    if (search && !(row.title ? row.title.toLowerCase().includes(search) || String(row.id) === search.replace(/^#/, '') : `${row.displayName} ${row.email ?? ''}`.toLowerCase().includes(search))) return false
    if (p.get('status') && row.status !== p.get('status')) return false
    if (p.get('role') && row.role !== p.get('role')) return false
    if (p.has('active') && (p.get('active') === 'true') === ['RESOLVED', 'CLOSED', 'CANCELLED'].includes(row.status)) return false
    return true
  }).sort((a, b) => (dated ? (b.createdAt ?? '').localeCompare(a.createdAt ?? '') : 0) || b.id - a.id)
  if (p.get('cursor')) {
    const [, id, createdAt] = JSON.parse(Buffer.from(p.get('cursor'), 'base64url').toString())
    matches = matches.filter(row => dated ? row.createdAt < createdAt || (row.createdAt === createdAt && row.id < id) : row.id < id)
  }
  const limit = Number(p.get('limit') || 25)
  const items = matches.slice(0, limit)
  const last = items.at(-1)
  const hasMore = matches.length > limit
  return { items, hasMore, nextCursor: hasMore ? Buffer.from(JSON.stringify(dated ? [1, last.id, last.createdAt] : [1, last.id])).toString('base64url') : null }
}

export function historyFixture(cycles, url) {
  const page = pageFixture(cycles.map(cycle => ({ ...cycle, originalId: cycle.id, id: cycle.sequenceNumber })), url, false)
  return { hasMore: page.hasMore, nextCursor: page.nextCursor, cycles: page.items.map(({ originalId, ...cycle }) => ({ ...cycle, id: originalId })) }
}

/**
 * The numbered-page contract (tickets, accounts, audit log, company
 * knowledge): page and pageSize in, { items, total, page, pageSize } out.
 * The old cursor parameters are refused, as the API refuses them.
 */
export function numberedFixture(rows, url, dated = true) {
  const p = url.searchParams
  if (p.has('cursor') || p.has('limit')) throw new Error(`Old list parameters sent to ${url.pathname}${url.search}`)
  const page = Number(p.get('page') ?? 1)
  const pageSize = Number(p.get('pageSize') ?? 20)
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100)
    throw new Error(`Invalid page request ${url.search}`)
  const all = new URL(url)
  all.searchParams.delete('page'); all.searchParams.delete('pageSize'); all.searchParams.set('limit', '1000000')
  const matches = pageFixture(rows, all, dated).items
  return { items: matches.slice((page - 1) * pageSize, page * pageSize), total: matches.length, page, pageSize }
}
