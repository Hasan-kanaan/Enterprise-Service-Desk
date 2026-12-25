// In-memory stand-in for /help/articles used by the browser flows.
export function helpFixture() {
  const now = () => new Date().toISOString()
  let nextId = 900
  let nextVersion = 9000
  const articles = []
  const ticketRequests = []
  const active = (ticketId) => ticketRequests.find((r) => r.ticketId === ticketId && ['OPEN', 'PUBLISHED'].includes(r.state))
  const stageOf = (r) => {
    const a = articles.find((item) => item.id === r.articleId)
    return r.state !== 'OPEN' ? r.state : a?.status === 'IN_REVIEW' ? 'IN_REVIEW' : r.writer ? 'WRITING' : 'NEEDS_PERSON'
  }
  const requestView = (r, user) => {
    const a = articles.find((item) => item.id === r.articleId)
    return { id: r.id, ticketId: r.ticketId, ticketTitle: r.ticketTitle, stage: stageOf(r), writer: r.writer, requestedBy: r.requestedBy, decidedBy: r.decidedBy ?? null, decidedAt: null,
      createdAt: r.createdAt, note: r.note ?? null, reason: r.reason ?? null, reviewNote: a?.reviewNote ?? null,
      article: a ? { id: a.id, title: version(a, a.currentVersionId).title } : null, mine: stageOf(r) === 'WRITING' && r.writer.id === user.id }
  }
  const ticketState = (ticketId, user) => {
    const found = ticketRequests.filter((r) => r.ticketId === ticketId).at(-1)
    const free = !active(ticketId)
    const request = found ? requestView(found, user) : null
    return { canWrite: free || (request.mine && !request.article), canAsk: free && user.role === 'MANAGER', canAssign: user.role === 'MANAGER' && request?.stage === 'NEEDS_PERSON', article: null, request }
  }
  const support = (user) => user.role === 'AGENT' || user.role === 'MANAGER'
  const person = (user) => ({ id: user.id, displayName: user.displayName ?? `User ${user.id}` })
  const version = (a, id) => a.versions.find((v) => v.id === id) ?? null
  const counts = (a) => ({
    helpful: [...a.votes.values()].filter(Boolean).length,
    notHelpful: [...a.votes.values()].filter((v) => !v).length,
  })
  const live = (a) => a.publishedVersionId !== null && a.status !== 'ARCHIVED'
  const managed = (a, user) => ({
    id: a.id, status: a.status, live: live(a), categoryId: a.categoryId, sourceTicketId: a.sourceTicketId,
    reviewNote: a.reviewNote, author: a.author, submittedAt: null, submittedBy: a.submittedBy ?? null, publishedAt: a.publishedAt, publishedBy: null,
    archivedAt: null, createdAt: a.createdAt, updatedAt: a.updatedAt,
    current: version(a, a.currentVersionId), published: version(a, a.publishedVersionId),
    canPublish: user.role === 'MANAGER',
    myFeedback: a.votes.get(user.id) ?? null,
    feedback: counts(a),
    ticketRequest: (() => {
      const r = ticketRequests.findLast((item) => item.articleId === a.id)
      return r ? { id: r.id, ticketId: r.ticketId, ticketStatus: fixture.ticketStatus, stage: stageOf(r), reason: r.reason ?? null, writer: r.writer, ...(user.role === 'MANAGER' ? { rating: 2 } : {}) } : null
    })(),
  })
  const addVersion = (a, user, title, body) => {
    const v = { id: nextVersion++, versionNumber: a.versions.length + 1, title, body, createdAt: now(), createdBy: person(user) }
    a.versions.push(v)
    a.currentVersionId = v.id
    a.updatedAt = now()
  }
  const fixture = {
    articles,
    requests: [],
    missing: [],
    unsourced: [],
    searchCap: 200,
    ticketStatus: 'IN_PROGRESS',
    ticketRequests,
    writers: [],
    ticketTitle: () => 'Ticket',
    seed(user, title, body, published = true) {
      const a = { id: nextId++, status: 'DRAFT', categoryId: null, sourceTicketId: null, reviewNote: null, author: person(user),
        publishedAt: null, publishedVersionId: null, currentVersionId: null, createdAt: now(), updatedAt: now(), versions: [], votes: new Map() }
      addVersion(a, user, title, body)
      if (published) Object.assign(a, { status: 'PUBLISHED', publishedVersionId: a.currentVersionId, publishedAt: now() })
      articles.push(a)
      return a
    },
    respond(request, user) {
      const url = new URL(request.url)
      const path = url.pathname
      const body = request.postData ? JSON.parse(request.postData) : {}
      fixture.requests.push({ method: request.method, path, body })
      const unsourced = path.match(/^\/help\/unsourced-tickets(?:\/(\d+)\/(dismiss|restore))?$/)
      if (unsourced) {
        if (!(support(user) || user.role === 'SUPER_ADMIN') || (unsourced[1] && user.role === 'AGENT')) return [403, { message: 'Forbidden resource' }]
        if (unsourced[1]) {
          fixture.unsourced.find((item) => item.ticketId === Number(unsourced[1])).dismissed = unsourced[2] === 'dismiss'
          return [204, null]
        }
        const items = fixture.unsourced.filter((item) => !item.dismissed).map(({ ticketId, title, category, at, noSource }) => ({ ticketId, title, category, at, noSource }))
        return [200, { items, total: items.length, page: 1, pageSize: 20 }]
      }
      const missing = path.match(/^\/help\/missing-articles(?:\/(\d+)\/(dismiss|restore))?$/)
      if (missing) {
        if (!(support(user) || user.role === 'SUPER_ADMIN') || (missing[1] && user.role === 'AGENT')) return [403, { message: 'Forbidden resource' }]
        if (missing[1]) {
          fixture.missing.find((item) => item.id === Number(missing[1])).dismissed = missing[2] === 'dismiss'
          return [204, null]
        }
        const items = fixture.missing.filter((item) => !item.dismissed).map(({ id, question, people, lastAskedAt, answeredBy }) => ({ id, question, people, lastAskedAt, answeredBy }))
        return [200, { items, total: items.length, page: 1, pageSize: 20 }]
      }
      const asked = path.match(/^\/help\/article-requests(?:\/(mine|tickets\/(\d+)(\/people)?|(\d+)\/(assign|pass-on|not-useful)))?$/)
      if (asked) {
        if (!support(user)) return [403, { message: 'Forbidden resource' }]
        if (asked[1] === 'mine') {
          const items = ticketRequests.map((r) => requestView(r, user)).filter((r) => r.mine || (r.stage === 'NEEDS_PERSON' && user.role === 'MANAGER'))
          return [200, { items, total: items.length }]
        }
        if (asked[3]) return [200, { items: fixture.writers }]
        if (asked[2]) return [200, ticketState(Number(asked[2]), user)]
        if (!asked[1]) {
          if (user.role !== 'MANAGER') return [403, { message: 'Forbidden resource' }]
          if (active(body.ticketId)) return [409, { message: 'There is already an article from this ticket' }]
          ticketRequests.push({ id: nextId++, ticketId: body.ticketId, ticketTitle: fixture.ticketTitle(body.ticketId), state: 'OPEN', writer: fixture.writers.find(({ id }) => id === body.writerId), requestedBy: person(user), note: body.note, createdAt: now() })
          return [201, ticketState(body.ticketId, user)]
        }
        const r = ticketRequests.find((item) => item.id === Number(asked[4]))
        if (asked[5] === 'not-useful') Object.assign(r, { state: 'NOT_USEFUL', reason: body.reason, decidedBy: person(user) })
        else r.writer = fixture.writers.find(({ id }) => id === body.writerId)
        return [200, ticketState(r.ticketId, user)]
      }
      if (path === '/help/suggestions') {
        const similar = articles.filter((a) => live(a) && version(a, a.publishedVersionId).title.toLowerCase().split(' ').some((word) => word.length > 2 && body.text.includes(word)))
        return [200, { mode: 'KEYWORD', keywordOnlyReason: null, articles: similar.slice(0, 5).map((a) => ({ id: a.id, title: version(a, a.publishedVersionId).title, excerpt: version(a, a.publishedVersionId).body.slice(0, 80), matchedBy: 'keyword' })) }]
      }
      if (path === '/help/article-requests/improve') {
        const a = articles.find((item) => item.id === body.articleId)
        const r = active(body.ticketId)
        const old = articles.find((item) => item.id === r.articleId)
        if (old) old.status = 'ARCHIVED'
        r.articleId = a.id
        addVersion(a, user, body.title, body.body)
        a.status = 'DRAFT'
        return [200, managed(a, user)]
      }
      if (path === '/help/articles/search' && request.method === 'GET') {
        const words = (url.searchParams.get('q') ?? '').toLowerCase()
        const items = articles
          .filter((a) => live(a) && version(a, a.publishedVersionId).title.toLowerCase().includes(words))
          .map((a) => ({ id: a.id, title: version(a, a.publishedVersionId).title }))
        return [200, { items }]
      }
      if (path === '/help/articles' && request.method === 'GET') {
        const status = url.searchParams.get('status')
        const search = (url.searchParams.get('search') ?? '').toLowerCase()
        const words = search.split(/\s+/).filter(Boolean)
        const matches = articles
          .filter((a) => (!support(user) || !status || status === 'PUBLISHED' ? live(a) : a.status === status))
          .map((a) => {
            const v = version(a, support(user) && status !== 'PUBLISHED' ? a.currentVersionId : a.publishedVersionId)
            const found = (text) => words.filter((word) => text.toLowerCase().includes(word)).length
            return { a, score: found(v.title) * 2 + found(v.body) }
          })
          .filter(({ score }) => !search || score > 0)
          .sort((x, y) => (search ? y.score - x.score : 0) || y.a.id - x.a.id)
          .map(({ a }) => a)
        const page = Number(url.searchParams.get('page'))
        const pageSize = Number(url.searchParams.get('pageSize'))
        const reachable = search ? matches.slice(0, fixture.searchCap) : matches
        const items = reachable
          .slice((page - 1) * pageSize, page * pageSize)
          .map((a) => ({
            id: a.id,
            title: version(a, support(user) && status && status !== 'PUBLISHED' ? a.currentVersionId : (a.publishedVersionId ?? a.currentVersionId)).title,
            categoryId: a.categoryId, publishedAt: a.publishedAt, updatedAt: a.updatedAt,
            ...(support(user) ? { status: a.status, live: live(a), author: a.author, feedback: counts(a) } : {}),
          }))
        return [200, {
          items,
          total: reachable.length,
          page,
          pageSize,
          ...(search ? { capped: matches.length > reachable.length } : {}),
        }]
      }
      if (path === '/help/articles' && request.method === 'POST') {
        if (!support(user)) return [403, { message: 'Only agents and managers can edit articles' }]
        const a = fixture.seed(user, body.title, body.body, false)
        a.categoryId = body.categoryId ?? null
        a.sourceTicketId = body.sourceTicketId ?? null
        if (body.sourceTicketId) {
          let r = active(body.sourceTicketId)
          if (!r) ticketRequests.push((r = { id: nextId++, ticketId: body.sourceTicketId, ticketTitle: fixture.ticketTitle(body.sourceTicketId), state: 'OPEN', writer: person(user), requestedBy: null, createdAt: now() }))
          r.articleId = a.id
        }
        return [201, managed(a, user)]
      }
      const match = path.match(/^\/help\/articles\/(\d+)(?:\/(.+))?$/)
      if (!match) return [404, { message: 'Unknown help endpoint' }]
      const a = articles.find((item) => item.id === Number(match[1]))
      if (!a || (!support(user) && !live(a))) return [404, { message: 'Article not found' }]
      const action = match[2]
      if (!action && request.method === 'GET') {
        if (support(user)) return [200, managed(a, user)]
        const v = version(a, a.publishedVersionId)
        return [200, { id: a.id, title: v.title, body: v.body, categoryId: a.categoryId, publishedAt: a.publishedAt, updatedAt: v.createdAt, myFeedback: a.votes.get(user.id) ?? null }]
      }
      if (action === 'feedback' && request.method === 'PUT') {
        if (!live(a)) return [404, { message: 'Article not found' }]
        a.votes.set(user.id, body.helpful)
        if (body.fromSuggestion) a.fromSuggestion = true
        return [200, { helpful: body.helpful }]
      }
      if ((action === 'opened' || action === 'solved') && request.method === 'POST') {
        if (!live(a)) return [404, { message: 'Article not found' }]
        a[action] = [...(a[action] ?? []), action === 'opened' ? body.source : user.id]
        return [200, {}]
      }
      if (!support(user)) return [403, { message: 'Only agents and managers can edit articles' }]
      const manager = user.role === 'MANAGER'
      if (!action && request.method === 'PUT') {
        if (body.expectedVersionId !== a.currentVersionId) return [409, { message: 'Someone saved a newer version; reload before editing' }]
        addVersion(a, user, body.title, body.body)
        a.categoryId = body.categoryId ?? null
        if (a.status === 'PUBLISHED') a.status = 'DRAFT'
        return [200, managed(a, user)]
      }
      const r = ticketRequests.find((item) => item.articleId === a.id && item.state === 'OPEN')
      if (action === 'contact-details') return [200, { found: version(a, a.currentVersionId).body.match(/\S+@\S+\.\w+/g) ?? [] }]
      if (action === 'reject') {
        if (!manager) return [403, {}]
        Object.assign(r, { state: 'REJECTED', reason: body.reason, decidedBy: person(user) })
        a.status = 'ARCHIVED'
        return [200, managed(a, user)]
      }
      if (action === 'publish' && manager && r) r.state = 'PUBLISHED'
      if (action === 'submit') { a.status = 'IN_REVIEW'; a.reviewNote = null; return [200, managed(a, user)] }
      if (action === 'publish') {
        if (!manager) return [403, { message: 'Only managers can review and publish' }]
        Object.assign(a, { status: 'PUBLISHED', publishedVersionId: a.currentVersionId, publishedAt: now(), reviewNote: null })
        return [200, managed(a, user)]
      }
      if (action === 'request-changes') {
        if (!manager) return [403, {}]
        Object.assign(a, { status: 'DRAFT', reviewNote: body.note })
        return [200, managed(a, user)]
      }
      if (action === 'archive') { if (!manager) return [403, {}]; a.status = 'ARCHIVED'; return [200, managed(a, user)] }
      if (action === 'restore') { if (!manager) return [403, {}]; a.status = a.publishedVersionId === a.currentVersionId ? 'PUBLISHED' : 'DRAFT'; return [200, managed(a, user)] }
      if (action === 'versions')
        return [200, [...a.versions].reverse().map((v) => ({ ...v, body: undefined, current: v.id === a.currentVersionId, published: v.id === a.publishedVersionId }))]
      const versionMatch = action.match(/^versions\/(\d+)(\/restore)?$/)
      if (versionMatch) {
        const v = version(a, Number(versionMatch[1]))
        if (!v) return [404, { message: 'Version not found' }]
        if (!versionMatch[2]) return [200, v]
        addVersion(a, user, v.title, v.body)
        if (a.status === 'PUBLISHED') a.status = 'DRAFT'
        return [200, managed(a, user)]
      }
      return [404, { message: 'Unknown help endpoint' }]
    },
  }
  return fixture
}
